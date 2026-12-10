import { allowedEndpoint } from "../shared/api-routes.js";

export const CACHE_TTL = 12 * 60_000;
export const ROOM_TTL = 25_000;
export const PREDICTION_ROOM_TTL = 15_000;
const RENDER_IDLE = 15 * 60_000;
const MEMORY_LIMIT = 96;

function cacheLifetime(path) {
  return /[?&]to=\d+$/.test(path) ? 6 * 60 * 60_000 : CACHE_TTL;
}

export class ApiError extends Error {
  constructor(code, retryAt = null) {
    super(code);
    this.code = code;
    this.retryAt = retryAt;
  }
}

function retryTime(header, now) {
  const seconds = header === null ? NaN : Number(header);
  if (Number.isFinite(seconds)) return now + Math.max(1, seconds) * 1000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(now + 1000, date) : now + 60_000;
}

export class FaceitApi {
  constructor({ connection, cache, fetcher = fetch.bind(globalThis), concurrency = 4, spacing = 210 }) {
    this.connection = connection;
    this.cache = cache;
    this.fetcher = fetcher;
    this.concurrency = concurrency;
    this.spacing = spacing;
    this.inFlight = new Map();
    this.memory = new Map();
    this.queue = [];
    this.active = 0;
    this.nextStart = 0;
    this.retryAt = 0;
    this.failures = 0;
    this.failureCode = null;
    this.render = /^https:\/\/[^/]+\.onrender\.com\//i.test(connection.proxy ?? "");
    this.lastReplyAt = null;
  }

  cold() {
    return this.render && (this.lastReplyAt === null || Date.now() - this.lastReplyAt >= RENDER_IDLE);
  }

  remember(key, entry) {
    this.memory.delete(key);
    if (this.memory.size >= MEMORY_LIMIT) this.memory.delete(this.memory.keys().next().value);
    this.memory.set(key, entry);
  }

  recover(code, retryAt = null) {
    this.failures += 1;
    const now = Date.now();
    const limiterActive = this.failureCode === "rate" && this.retryAt > now;
    this.failureCode = limiterActive ? "rate" : code;
    const wait = ["unauthorized", "forbidden", "upstream-auth"].includes(code)
      ? 60_000 : Math.min(60_000, 2000 * 2 ** Math.min(this.failures - 1, 5));
    this.retryAt = Math.max(this.retryAt, retryAt ?? (limiterActive ? this.retryAt : now + wait));
    return new ApiError(this.failureCode, this.retryAt);
  }

  async verify(signal) {
    const data = await this.get("/status", { signal, ttl: 0 });
    if (data?.status !== "ok" || !Number.isFinite(data.checkedAt)) throw this.recover("proxy-response");
    return data;
  }

  schedule(task, signal, spacing) {
    return new Promise((resolve, reject) => {
      const abort = () => {
        this.queue = this.queue.filter(item => item !== entry);
        if (!this.queue.length) {
          clearTimeout(this.timer);
          this.timer = null;
        }
        reject(signal.reason);
      };
      const entry = { task, resolve, reject, abort, signal, spacing };
      this.queue.push(entry);
      signal.addEventListener("abort", abort, { once: true });
      this.pump();
    });
  }

  pump() {
    if (this.timer || !this.queue.length || this.active >= this.concurrency || this.active && this.cold()) return;
    const delay = this.nextStart - Date.now();
    if (delay > 0) {
      this.timer = setTimeout(() => { this.timer = null; this.pump(); }, delay);
      return;
    }
    const { task, resolve, reject, signal, abort, spacing } = this.queue.shift();
    signal.removeEventListener("abort", abort);
    this.active += 1;
    this.nextStart = Date.now() + Math.max(this.spacing, spacing ?? 0);
    task().then(resolve, reject).finally(() => {
      this.active -= 1;
      this.pump();
    });
    this.pump();
  }

  get(path, { signal, ttl = cacheLifetime(path), spacing } = {}) {
    if (path !== "/status" && !allowedEndpoint(path)) return Promise.reject(new ApiError("invalid"));
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (!this.connection.proxy) return Promise.reject(new ApiError("no-api"));
    const cacheKey = this.connection.revision + ":" + path;
    const freshKey = cacheKey + ":fresh";
    const requestKey = ttl === 0 || this.inFlight.has(freshKey) ? freshKey : cacheKey;
    let request = this.inFlight.get(requestKey);
    if (!request) {
      const controller = new AbortController();
      request = { controller, consumers: 0 };
      request.result = this.load(path, cacheKey, ttl, controller.signal, spacing).finally(() => {
        if (this.inFlight.get(requestKey) === request) this.inFlight.delete(requestKey);
      });
      this.inFlight.set(requestKey, request);
    }
    request.consumers += 1;
    return new Promise((resolve, reject) => {
      const finish = callback => value => {
        if (finished) return;
        finished = true;
        signal?.removeEventListener("abort", abort);
        request.consumers -= 1;
        callback(value);
      };
      let finished = false;
      const fail = finish(reject);
      const abort = () => {
        fail(signal.reason);
        if (!request.consumers) {
          if (this.inFlight.get(requestKey) === request) this.inFlight.delete(requestKey);
          request.controller.abort();
        }
      };
      signal?.addEventListener("abort", abort, { once: true });
      request.result.then(finish(resolve), fail);
    });
  }

  async load(path, cacheKey, ttl, signal, spacing) {
    let cached = ttl > 0 ? this.memory.get(cacheKey) : null;
    if (ttl > 0 && !(cached?.expires > Date.now())) {
      this.memory.delete(cacheKey);
      cached = await this.cache.read(cacheKey).catch(() => null);
    }
    signal.throwIfAborted();
    if (cached?.expires > Date.now()) {
      this.remember(cacheKey, cached);
      return cached.data;
    }
    return this.schedule(async () => {
      if (this.retryAt > Date.now()) throw new ApiError(this.failureCode, this.retryAt);
      const { proxy, proxyToken } = this.connection;
      const headers = { Accept: "application/json" };
      if (proxyToken) headers.Authorization = "Bearer " + proxyToken;
      // Chrome can terminate a service worker while a fetch waits over 30 s.
      // Let visible features retry a sleeping host without adding health probes.
      const cold = this.cold();
      const timeout = cold || /^\/matches\/[^/]+$/.test(path) ? 25_000 : 12_000;
      const combined = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
      let response;
      try {
        response = await this.fetcher(proxy + path, {
          method: "GET", headers, signal: combined, credentials: "omit", redirect: "error",
          cache: "no-store"
        });
      } catch {
        signal.throwIfAborted();
        throw this.recover(cold ? "warming" : "unavailable");
      }
      if (response.status < 500) this.lastReplyAt = Date.now();
      if (response.status === 429) {
        throw this.recover("rate", retryTime(response.headers.get("Retry-After"), Date.now()));
      }
      if (!response.ok) {
        const code = ({ 400: "invalid", 401: "unauthorized", 403: "forbidden", 404: "not-found" })[response.status];
        if (response.status === 401 || response.status === 403) throw this.recover(code);
        if (response.status < 500) throw new ApiError(code ?? "proxy-response");
        const body = await response.json().catch(() => null);
        signal.throwIfAborted();
        const retry = response.headers.get("Retry-After");
        const failure = body?.error === "upstream-auth" ? "upstream-auth" : cold && !body ? "warming" : "unavailable";
        throw this.recover(failure,
          retry ? retryTime(retry, Date.now()) : null);
      }
      let data;
      try {
        data = await response.json();
      } catch {
        signal.throwIfAborted();
        throw this.recover("proxy-response");
      }
      signal.throwIfAborted();
      this.lastReplyAt = Date.now();
      if (Date.now() >= this.retryAt) {
        this.failures = 0;
        this.retryAt = 0;
        this.failureCode = null;
      }
      if (ttl > 0) {
        const entry = { data, expires: Date.now() + ttl };
        this.remember(cacheKey, entry);
        await this.cache.write(cacheKey, entry).catch(() => {});
      } else if (/^\/matches\/[^/]+$/.test(path)) {
        // An explicit roster/phase refresh supersedes the cached snapshot.
        const entry = { data, expires: Date.now() + PREDICTION_ROOM_TTL };
        this.remember(cacheKey, entry);
        await this.cache.write(cacheKey, entry).catch(() => {});
      }
      return data;
    }, signal, spacing);
  }
}
