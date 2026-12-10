
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { pathToFileURL } from "node:url";
import { allowedEndpoint, API_ORIGIN } from "../extension/shared/api-routes.js";

const digest = value => createHash("sha256").update(value).digest();
const minute = 60_000;
const cacheBudget = 24 * 1024 * 1024;
const cacheEntries = 500;

export function createProxy({
  key,
  tokens = [],
  fetcher = fetch,
  perClient = 90,
  globalLimit = 120,
  concurrency = 8,
  trustedProxy = false
}) {
  if (
    typeof key !== "string" ||
    !key ||
    /\s/.test(key) ||
    tokens.some(token => !/^[A-Za-z0-9_-]{32,4096}$/.test(token))
  ) {
    throw new Error(
      "Set FACEIT_DATA_KEY and use strong tokens if private access is enabled."
    );
  }

  const allowed = tokens.map(digest);
  const windows = new Map();
  const cache = new Map();
  const pending = new Map();

  let blockedUntil = 0;
  let sweepAt = 0;
  let cacheSweepAt = 0;
  let cacheBytes = 0;

  function evict(path) {
    const entry = cache.get(path);
    if (!entry) return;
    cacheBytes -= entry.bytes;
    cache.delete(path);
  }

  function remember(path, result) {
    const now = Date.now();
    if (now >= cacheSweepAt) {
      for (const [id, value] of cache) if (value.expires <= now) evict(id);
      cacheSweepAt = now + minute;
    }
    evict(path);
    if (result.bytes > cacheBudget) return;
    while (cache.size >= cacheEntries || cacheBytes + result.bytes > cacheBudget) evict(cache.keys().next().value);
    cache.set(path, result);
    cacheBytes += result.bytes;
  }

  function quota(key, limit, now) {
    if (now >= sweepAt) {
      for (const [id, entry] of windows) {
        if (entry.expires <= now) windows.delete(id);
      }
      sweepAt = now + minute;
    }

    const current = windows.get(key);

    if (!current && windows.size >= 8192) {
      return Math.ceil((sweepAt - now) / 1000);
    }

    const bucket = current?.expires > now
      ? current
      : { count: 0, expires: now + minute };

    if (bucket.count >= limit) {
      return Math.ceil((bucket.expires - now) / 1000);
    }

    bucket.count += 1;
    windows.set(key, bucket);

    return 0;
  }

  function reply(response, status, body, headers = {}) {
    response.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers
    });

    response.end(body);
  }

  async function upstream(path) {
    const probe = path === "/status";

    const response = await fetcher(
      API_ORIGIN + "/data/v4" + (probe ? "/games/cs2" : path),
      {
        headers: {
          Accept: "application/json",
          Authorization: "Bearer " + key
        },
        redirect: "error",
        signal: AbortSignal.timeout(10_000)
      }
    );

    const retry = response.headers.get("Retry-After");

    if (!response.ok) {
      if (response.status === 429) {
        const delay = retry && /^\d+$/.test(retry)
          ? Number(retry) * 1000
          : Date.parse(retry) - Date.now();

        blockedUntil = Math.max(blockedUntil, Date.now() + (
          Number.isFinite(delay)
            ? Math.max(1000, delay)
            : minute
        ));
      }

      const denied =
        response.status === 401 ||
        response.status === 403;

      return {
        code: denied
          ? 503
          : [400, 404, 429, 503].includes(response.status)
            ? response.status
            : 502,

        body: JSON.stringify({
          error: denied
            ? "upstream-auth"
            : "FACEIT response unavailable"
        }),

        headers: retry
          ? { "Retry-After": retry }
          : {}
      };
    }

    const payload = await response.json();

    if (probe && payload?.game_id !== "cs2") {
      throw new Error("Invalid upstream health response");
    }

    const body = JSON.stringify(
      probe
        ? {
            status: "ok",
            checkedAt: Date.now()
          }
        : payload
    );

    const ttl =
      probe || /^\/matches\/[^/]+$/.test(path)
        ? 15_000
        : /^\/matches\/[^/]+\/stats$/.test(path)
          ? 25_000
          : /[?&]to=\d+$/.test(path) ? 60 * minute : 12 * minute;

    const result = {
      code: 200,
      body,
      bytes: Buffer.byteLength(body),
      expires: Date.now() + ttl
    };

    remember(path, result);

    return result;
  }

  return createServer(
    {
      requestTimeout: 15_000,
      headersTimeout: 10_000,
      maxHeaderSize: 8_192
    },

    async (request, response) => {
      const now = Date.now();

      // FIX: Parse URL safely and separate query parameters.
      let url;

      try {
        url = new URL(
          request.url || "/",
          "http://localhost"
        );
      } catch {
        reply(response, 400, '{"error":"Invalid URL"}');
        return;
      }

      if (
        request.method !== "GET" ||
        !request.url?.startsWith("/faceit/") ||
        !url.pathname.startsWith("/faceit/")
      ) {
        reply(response, 404, '{"error":"Not found"}');
        return;
      }

      // FIX: Status endpoint ignores tracking parameters.
      const path =
        url.pathname === "/faceit/status" ||
        url.pathname === "/faceit/status/"
          ? "/status"
          : request.url.slice("/faceit".length);

      if (path !== "/status" && !allowedEndpoint(path)) {
        reply(response, 404, '{"error":"Not found"}');
        return;
      }

      const auth = request.headers.authorization;

      const presented =
        typeof auth === "string" &&
        /^Bearer [A-Za-z0-9_-]{32,4096}$/.test(auth)
          ? digest(auth.slice(7))
          : null;

      const index = presented
        ? allowed.findIndex(
            token => timingSafeEqual(token, presented)
          )
        : -1;

      if (allowed.length && index === -1) {
        reply(
          response,
          401,
          '{"error":"Proxy access required"}'
        );
        return;
      }

      const forwarded =
        request.headers["x-faceitaura-client-ip"];

      const socket =
        request.socket.remoteAddress ?? "";

      const local = [
        "127.0.0.1",
        "::1",
        "::ffff:127.0.0.1"
      ].includes(socket);

      const ip =
        trustedProxy &&
        local &&
        typeof forwarded === "string" &&
        isIP(forwarded)
          ? forwarded
          : socket;

      const retry = quota(
        index >= 0
          ? "token:" + index
          : "client:" + ip,
        perClient,
        now
      );

      if (retry) {
        reply(
          response,
          429,
          '{"error":"Client rate limit"}',
          { "Retry-After": retry }
        );
        return;
      }

      let result = cache.get(path);

      if (result?.expires > now) {
        cache.delete(path);
        cache.set(path, result);
        reply(response, result.code, result.body, { "Cache-Status": "FaceitAura; hit" });
        return;
      }
      if (result) evict(path);

      if (blockedUntil > now) {
        reply(
          response,
          429,
          '{"error":"FACEIT rate limit"}',
          {
            "Retry-After": Math.ceil(
              (blockedUntil - now) / 1000
            )
          }
        );
        return;
      }

      let job = pending.get(path);
      const shared = Boolean(job);

      if (!job) {
        if (pending.size >= concurrency) {
          reply(
            response,
            503,
            '{"error":"Proxy temporarily busy"}',
            { "Retry-After": 2 }
          );
          return;
        }

        const retry = quota(
          "global",
          globalLimit,
          now
        );

        if (retry) {
          reply(
            response,
            429,
            '{"error":"Proxy rate limit"}',
            { "Retry-After": retry }
          );
          return;
        }

        job = upstream(path).finally(
          () => pending.delete(path)
        );

        pending.set(path, job);
      }

      try {
        result = await job;
        if (response.destroyed) return;
        reply(
          response,
          result.code,
          result.body,
          result.code === 200 ? { "Cache-Status": shared ? "FaceitAura; fwd=uri-miss; collapsed" : "FaceitAura; fwd=uri-miss" } : result.headers
        );
      } catch {
        if (response.destroyed) return;
        reply(
          response,
          502,
          '{"error":"FACEIT unavailable"}'
        );
      }
    }
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const hosted = process.env.RENDER === "true";

  const port = Number(
    (hosted && process.env.PORT) ||
    process.env.FACEITAURA_PROXY_PORT ||
    8787
  );

  const globalLimit = Number(
    process.env.FACEITAURA_PROXY_LIMIT || 120
  );

  const perClient = Number(
    process.env.FACEITAURA_CLIENT_LIMIT || 90
  );

  if (
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    !Number.isInteger(globalLimit) ||
    globalLimit < 1 ||
    !Number.isInteger(perClient) ||
    perClient < 1
  ) {
    throw new Error("Invalid proxy configuration.");
  }

  const server = createProxy({
    key: process.env.FACEIT_DATA_KEY,

    tokens: (
      process.env.FACEITAURA_PROXY_TOKENS ?? ""
    )
      .split(",")
      .map(token => token.trim())
      .filter(Boolean),

    globalLimit,
    perClient,

    trustedProxy:
      process.env.FACEITAURA_TRUST_LOCAL_PROXY === "1"
  });

  const host = hosted
    ? "0.0.0.0"
    : "127.0.0.1";

  server.listen(port, host, () => {
    console.log(
      "FaceitAura Proxy listening on " + host + ":" + port
    );
  });
}
