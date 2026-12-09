import { allowedEndpoint } from "../shared/api-routes.js";

export const CACHE_TTL = 12 * 60_000;
export const ROOM_TTL = 25_000;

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
  constructor({ connection, cache, fetcher = fetch, concurrency = 4, spacing = 210 }) {
    this.connection = connection;
    this.cache = cache;
    this.fetcher = fetcher;
    this.concurrency = concurrency;
    this.spacing = spacing;
    this.inFlight = new Map();
    this.queue = [];
    this.active = 0;
    this.nextStart = 0;
    this.retryAt = 0;
    this.failures = 0;
    this.failureCode = null;
  }

  recover(code, retryAt = null) {
    this.failures += 1;
    this.failureCode = code;
    const wait = ["unauthorized", "forbidden", "upstream-auth"].includes(code)
      ? 60_000 : Math.min(60_000, 2000 * 2 ** Math.min(this.failures - 1, 5));
    this.retryAt = retryAt ?? Date.now() + wait;
    return new ApiError(code, this.retryAt);
  }

  async verify(signal) {
    const data = await this.get("/status", { signal, ttl: 0 });
    if (data?.status !== "ok" || !Number.isFinite(data.checkedAt)) throw this.recover("proxy-response");
    return data;
  }

  schedule(task, signal) {
    return new Promise((resolve, reject) => {
      const abort = () => {
        this.queue = this.queue.filter(item => item !== entry);
        reject(signal.reason);
      };
      const entry = { task, resolve, reject, abort, signal };
      this.queue.push(entry);
      signal.addEventListener("abort", abort, { once: true });
      this.pump();
    });
  }

  pump() {
    if (this.timer || !this.queue.length || this.active >= this.concurrency) return;
    const delay = this.nextStart - Date.now();
    if (delay > 0) {
      this.timer = setTimeout(() => { this.timer = null; this.pump(); }, delay);
      return;
    }
    const { task, resolve, reject, signal, abort } = this.queue.shift();
    signal.removeEventListener("abort", abort);
    this.active += 1;
    this.nextStart = Date.now() + this.spacing;
    task().then(resolve, reject).finally(() => {
      this.active -= 1;
      this.pump();
    });
    this.pump();
  }

  get(path, { signal, ttl = CACHE_TTL } = {}) {
    if (path !== "/status" && !allowedEndpoint(path)) return Promise.reject(new ApiError("invalid"));
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (!this.connection.proxy) return Promise.reject(new ApiError("no-api"));
    const cacheKey = this.connection.revision + ":" + path;
    let request = this.inFlight.get(cacheKey);
    if (!request) {
      const controller = new AbortController();
      request = { controller, consumers: 0 };
      request.result = this.load(path, cacheKey, ttl, controller.signal).finally(() => {
        if (this.inFlight.get(cacheKey) === request) this.inFlight.delete(cacheKey);
      });
      this.inFlight.set(cacheKey, request);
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
          this.inFlight.delete(cacheKey);
          request.controller.abort();
        }
      };
      signal?.addEventListener("abort", abort, { once: true });
      request.result.then(finish(resolve), fail);
    });
  }

  async load(path, cacheKey, ttl, signal) {
    const cached = ttl > 0 ? await this.cache.read(cacheKey).catch(() => null) : null;
    signal.throwIfAborted();
    if (cached?.expires > Date.now()) return cached.data;
    return this.schedule(async () => {
      if (this.retryAt > Date.now()) throw new ApiError(this.failureCode, this.retryAt);
      const { proxy, proxyToken } = this.connection;
      const headers = { Accept: "application/json" };
      if (proxyToken) headers.Authorization = "Bearer " + proxyToken;
      const combined = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
      let response;
      try {
        response = await this.fetcher(proxy + path, {
          method: "GET", headers, signal: combined, credentials: "omit", redirect: "error",
          cache: "no-store"
        });
      } catch {
        signal.throwIfAborted();
        throw this.recover("unavailable");
      }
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
        throw this.recover(body?.error === "upstream-auth" ? "upstream-auth" : "unavailable",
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
      if (Date.now() >= this.retryAt) {
        this.failures = 0;
        this.retryAt = 0;
        this.failureCode = null;
      }
      if (ttl > 0) await this.cache.write(cacheKey, { data, expires: Date.now() + ttl }).catch(() => {});
      return data;
    }, signal);
  }
}
