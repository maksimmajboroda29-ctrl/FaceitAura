import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import {
  calculateAuraRating, category, summarize, matchMvp, eloChanges
} from "../extension/shared/engine.js";
import { predictTeams } from "../extension/shared/predict.js";
import { allowedEndpoint } from "../extension/shared/api-routes.js";
import { DEFAULTS, decodeImage, encodeImage, sanitize } from "../extension/shared/config.js";
import { FaceitApi } from "../extension/background/api.js";
import { DEFAULT_PROXY } from "../extension/background/proxy-config.js";
import { normalizeHistory, normalizeMatch, normalizeMatchStats } from "../extension/background/normalize.js";
import { buildRecords, rivalry } from "../extension/background/service.js";
import { createProxy } from "../proxy/server.mjs";
import { players, playerId, roomId, finishedId, room, scoreboard, matchRows } from "./fixtures.mjs";

test("Manifest V3 entry points exist and permissions are scoped", async () => {
  const root = new URL("../extension/", import.meta.url);
  const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8"));
  assert.equal(manifest.name, "FaceitAura");
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["storage", "scripting"]);
  assert.ok(!manifest.host_permissions.some(origin => origin.includes("open.faceit.com")));
  assert.ok(manifest.host_permissions.includes(new URL(DEFAULT_PROXY).origin + "/*"));
  assert.equal(manifest.content_scripts[0].run_at, "document_start");
  const content = manifest.content_scripts.flatMap(item => [...item.js, ...(item.css ?? [])]);
  for (const file of [manifest.background.service_worker, manifest.action.default_popup, ...content]) {
    assert.ok((await stat(new URL(file, root))).isFile());
  }
  assert.ok((await stat(new URL("assets/sakura.webp", root))).size > 100_000);
  assert.equal(manifest.description, "__MSG_extensionDescription__");
  for (const language of ["en", "ru"]) {
    const { extensionDescription } = JSON.parse(await readFile(new URL(`_locales/${language}/messages.json`, root), "utf8"));
    assert.ok(extensionDescription.message.length > 0 && extensionDescription.message.length <= 132);
  }
  for (const size of [16, 32, 48, 128]) {
    const icon = await readFile(new URL(manifest.icons[size], root));
    assert.equal(icon.toString("ascii", 12, 16), "IHDR");
    assert.equal(icon.readUInt32BE(16), size);
    assert.equal(icon.readUInt32BE(20), size);
  }
});

test("Aura formula matches the reference including zero deaths and invalid input", () => {
  const normal = { kills: 14, deaths: 14, rounds: 20, adr: 75, won: true };
  assert.equal(calculateAuraRating(normal), 5.60);
  assert.equal(calculateAuraRating({ ...normal, won: false }), 5.40);
  assert.equal(calculateAuraRating({ ...normal, deaths: 0 }), 6.50);
  assert.equal(calculateAuraRating({ kills: 0, deaths: 5, rounds: 13, adr: 0, won: false }), 1);
  assert.equal(calculateAuraRating({ kills: 50, deaths: 0, rounds: 13, adr: 530, won: true }), 10);
  for (const invalid of [{ rounds: 0 }, { kills: -1 }, { adr: null }, { won: null }, { deaths: Infinity }, { kills: NaN }]) {
    assert.equal(calculateAuraRating({ ...normal, ...invalid }), null);
  }
});

test("Category names, colors and both ends of every interval", () => {
  const groups = [
    [1, 2.99, "Terrible", "#FF202C"], [3, 3.99, "Bad", "#FF5323"],
    [4, 4.99, "Below Average", "#FFDA26"], [5, 5.99, "Average", "#D7E83A"],
    [6, 6.99, "Good", "#A0F52B"], [7, 7.99, "Really Great", "#39FF45"],
    [8, 8.99, "Amazing Performance", "#39FF45"], [9, 10, "Donk???", "#BD55FF"]
  ];
  for (const [low, high, name, color] of groups) {
    for (const edge of [low, high]) {
      assert.equal(category(edge).name, name);
      assert.equal(category(edge).color, color);
    }
  }
  for (const input of [null, undefined, NaN, Infinity, 0.99, 10.01]) assert.equal(category(input), null);
});

test("History uses up to 20 valid ratings, deduplicates maps and preserves missing ADR", () => {
  const source = matchRows();
  source.items[0].stats.ADR = "";
  source.items.push(source.items[1]);
  const matches = normalizeHistory(source);
  const summary = summarize(matches);
  assert.equal(matches.length, 22);
  assert.equal(matches[0].rating, null);
  assert.equal(matches[0].adr, null);
  assert.equal(summary.auraCount, 20);
  assert.equal(summary.results.length, 5);
  assert.equal(summarize(matches.slice(0, 2)).form.state, null);
  assert.equal(summarize([]).aura, null);
});

test("MVP can go to a losing player and requires all ten valid lines; ties use ADR and K/R", () => {
  const match = normalizeMatch(room(finishedId));
  const stats = normalizeMatchStats(scoreboard(), match);
  const roster = players.map(player => player.player_id);
  assert.equal(stats[playerId()].won, false);
  assert.equal(stats[playerId()].winrate, 0);
  assert.equal(stats[playerId(9)].winrate, 1);
  assert.ok(stats[playerId()].hs > 70 && stats[playerId()].hs < 72);
  assert.equal(stats[playerId()].elo, null);
  assert.equal(matchMvp(stats, roster), playerId());
  stats[playerId(1)] = { ...stats[playerId(1)], rating: stats[playerId()].rating, adr: 140 };
  assert.equal(matchMvp(stats, roster), playerId(1));
  stats[playerId(1)].adr = stats[playerId()].adr;
  assert.equal(matchMvp(stats, roster), playerId());
  stats[playerId(9)].rating = null;
  assert.equal(matchMvp(stats, roster), null);
  assert.equal(matchMvp({}, roster), null);
  assert.equal(matchMvp(stats, roster.slice(0, 9)), null);
});

test("Prediction uses ten players, is symmetric and reweights the available evidence", () => {
  const make = (offset, elo, wins, count = 20, opponentEdge = 0) => ({ players: Array.from({ length: 5 }, (_, index) => ({
    id: offset + index, elo, evidence: {
      ratings: Array.from({ length: count }, () => ({ rating: 7.2, opponentEdge })),
      form: [true, false, true, true, false].slice(0, count),
      maps: count > 1 ? { mirage: { wins, n: 30 }, inferno: { wins: 30 - wins, n: 30 } } : {},
      synergy: count > 1 ? { value: 0.2, coverage: 1 } : null
    }
  })) });
  const equal = predictTeams([make(0, 2200, 20), make(5, 2200, 20)], "mirage");
  assert.equal(equal.a, 50);
  assert.equal(equal.b, 50);
  assert.equal(equal.confidence, "High Confidence");
  const a = make(0, 3200, 20);
  const b = make(5, 1200, 10);
  const predicted = predictTeams([a, b], "mirage");
  assert.ok(predicted.a > 65);
  assert.equal(Math.round(predicted.a * 10) + Math.round(predicted.b * 10), 1000);
  assert.equal(predicted.a, predictTeams([b, a], "mirage").b);
  assert.ok(predicted.a > predictTeams([a, b], "inferno").a);
  const noMap = predictTeams([a, b], "");
  assert.equal(noMap.confidence, "Medium Confidence");
  assert.equal(noMap.factors.find(factor => factor.key === "map").effective, 0);
  assert.ok(noMap.factors.find(factor => factor.key === "elo").effective > 0.35);
  const placement = predictTeams([make(0, 0, 20, 20, 3), make(5, null, 10, 20, -3)], "mirage");
  assert.equal(placement.confidence, "Medium Confidence");
  assert.deepEqual(placement.factors[0].observed, [null, null]);
  assert.equal(placement.factors[0].effective, 0);
  assert.ok(placement.factors[1].edge > 0);
  assert.equal(predictTeams([make(0, 2200, 0, 1), make(5, 1800, 0, 1)], "").a, null);
  assert.equal(predictTeams([a, a], "mirage").a, null);
});

test("ELO differences across gaps in match history are not treated as single-match changes", () => {
  const older = { id: "older", elo: 1950 };
  const newer = { id: "newer", elo: 2000, won: true };
  assert.deepEqual(eloChanges([newer, older]), []);
  assert.deepEqual(eloChanges([{ ...newer, previousId: older.id }, older]), [{ value: 50, won: true }]);
});

test("Rival uses player IDs and records link supported matches", () => {
  const match = room(finishedId);
  const ally = rivalry([match], playerId(), playerId(1));
  const opponent = rivalry([match], playerId(), playerId(6));
  assert.equal(ally.allyLosses, 1);
  assert.equal(opponent.opposed, 1);
  assert.equal(opponent.losses, 1);
  assert.equal(rivalry([match], playerId(), "MyPlayer"), null);
  const entries = buildRecords(normalizeHistory(matchRows()), [{ id: finishedId, winner: playerId() }], playerId());
  assert.equal(entries.mvps.value, 1);
  assert.equal(entries.mvps.id, finishedId);
  assert.equal(entries.kills.value, 25);
  assert.equal(entries.streak.value, 2);
});

test("Settings bounds and wallpaper encoding preserve formats and reject unrelated files", async () => {
  const settings = sanitize({ language: "ru", blur: 300, darkness: -1, radius: 15, accent: "red", enabled: false });
  assert.deepEqual([settings.language, settings.blur, settings.darkness, settings.radius, settings.accent, settings.enabled],
    ["ru", 30, 0, 15, "#E99BB8", false]);
  assert.deepEqual([DEFAULTS.appearance, DEFAULTS.blur, DEFAULTS.darkness, DEFAULTS.transparency,
    DEFAULTS.accent, DEFAULTS.radius, DEFAULTS.builtinWallpaper], [true, 2, 30, 65, "#E99BB8", 10, true]);
  for (const [type, bytes] of [
    ["jpeg", [255, 216, 255]], ["png", [137, 80, 78, 71, 13, 10, 26, 10]],
    ["webp", [...Buffer.from("RIFF0000WEBP")]], ["gif", [...Buffer.from("GIF89a")]]
  ]) {
    const uri = "data:image/" + type + ";base64," + Buffer.from(bytes).toString("base64");
    const blob = decodeImage(uri);
    assert.equal(blob.type, "image/" + type);
    assert.equal(await encodeImage(blob), uri);
  }
  assert.throws(() => decodeImage("data:image/png;base64,AAAA"));
  assert.throws(() => decodeImage("data:image/svg+xml;base64,AAAA"));
});

function apiFixture(fetcher, proxy = "https://stats.example.test/faceit") {
  const store = new Map();
  const api = new FaceitApi({
    connection: { proxy, revision: "test" }, fetcher, spacing: 0,
    cache: { read: async key => store.get(key), write: async (key, value) => store.set(key, value) }
  });
  return { api, store };
}

test("Data API uses the documented allowlist, deduplicates requests and caches for 12 minutes", async () => {
  const path = "/matches/" + roomId;
  let calls = 0;
  const { api, store } = apiFixture(async (url, options) => {
    calls += 1;
    assert.equal(url, "https://stats.example.test/faceit" + path);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.credentials, "omit");
    return Response.json({ ready: true });
  });
  assert.ok(allowedEndpoint("/players/" + playerId() + "/games/cs2/stats?limit=100"));
  assert.ok(!allowedEndpoint("/players/" + playerId() + "/games/cs2/stats?limit=101"));
  assert.ok(!allowedEndpoint("/players?nickname=x&nickname=y"));
  await assert.rejects(api.get("//example.org"), { code: "invalid" });
  const values = await Promise.all([api.get(path), api.get(path)]);
  assert.deepEqual(values, [{ ready: true }, { ready: true }]);
  assert.equal(calls, 1);
  assert.ok([...store.values()][0].expires - Date.now() > 11 * 60_000);
  assert.deepEqual(await api.get(path), { ready: true });
  assert.equal(calls, 1);
});

test("API cancellation is per consumer and aborts shared fetch once no consumer remains", async () => {
  const path = "/matches/" + roomId;
  let signal;
  const { api } = apiFixture(async (_, options) => {
    signal = options.signal;
    await pause(25, null, { signal });
    return Response.json({});
  });
  const a = new AbortController();
  const b = new AbortController();
  const one = api.get(path, { signal: a.signal });
  const two = api.get(path, { signal: b.signal });
  await pause(2);
  a.abort();
  await assert.rejects(one, { name: "AbortError" });
  assert.equal(signal.aborted, false);
  b.abort();
  await assert.rejects(two, { name: "AbortError" });
  assert.equal(signal.aborted, true);
  assert.deepEqual(await api.get(path), {});
});

test("API handles missing credentials, authentication, 404, 503 and Retry-After", async () => {
  const path = "/matches/" + roomId;
  for (const [status, code] of [[401, "unauthorized"], [403, "forbidden"], [404, "not-found"], [503, "unavailable"]]) {
    const { api } = apiFixture(async () => new Response(null, { status }));
    await assert.rejects(api.get(path), { code });
  }
  const missing = apiFixture(async () => assert.fail("Unexpected network call"), "").api;
  await assert.rejects(missing.get(path), { code: "no-api" });
  let calls = 0;
  const { api } = apiFixture(async () => {
    calls += 1;
    return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
  });
  await assert.rejects(api.get(path), error => error.code === "rate" && error.retryAt > Date.now() + 55_000);
  await assert.rejects(api.get(path + "/stats"), { code: "rate" });
  assert.equal(calls, 1);
});

test("Optional proxy authenticates, limits traffic and sends only the server secret to FACEIT", async t => {
  const token = "0123456789abcdefghijklmnopqrstuvwxyz_TEST";
  let upstream = 0;
  const server = createProxy({ key: "server-only", tokens: [token], perClient: 2, fetcher: async (url, options) => {
    upstream += 1;
    assert.equal(url, "https://open.faceit.com/data/v4/matches/" + roomId);
    assert.equal(options.headers.Authorization, "Bearer server-only");
    return Response.json({ ok: true });
  } });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port + "/faceit";
  const options = { headers: { Authorization: "Bearer " + token } };
  const url = base + "/matches/" + roomId;
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(base + "/arbitrary", options)).status, 404);
  assert.equal((await fetch(url, options)).status, 200);
  assert.equal((await fetch(url, options)).status, 200);
  assert.equal((await fetch(url, options)).status, 429);
  assert.equal(upstream, 1);
});

test("Public proxy probes the real upstream, handles an invalid key and supports anonymous recovery", async t => {
  let status = 403;
  let calls = 0;
  assert.throws(() => createProxy({ key: "" }), /FACEIT_DATA_KEY/);
  const server = createProxy({ key: "server-only", fetcher: async (url, options) => {
    assert.equal(url, "https://open.faceit.com/data/v4/games/cs2");
    assert.equal(options.headers.Authorization, "Bearer server-only");
    calls += 1;
    return Response.json(status === 200 ? { game_id: "cs2" } : {}, { status });
  } });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const proxy = "http://127.0.0.1:" + server.address().port + "/faceit";
  const down = await fetch(proxy + "/status");
  assert.equal(down.status, 503);
  assert.deepEqual(await down.json(), { error: "upstream-auth" });
  const { api } = apiFixture(fetch, proxy);
  await assert.rejects(api.verify(), { code: "upstream-auth" });
  status = 200;
  const fresh = apiFixture(fetch, proxy).api;
  const healthy = await fresh.verify();
  assert.equal(healthy.status, "ok");
  assert.ok(healthy.checkedAt > 0);
  assert.equal((await fresh.verify()).checkedAt, healthy.checkedAt);
  assert.equal(calls, 3);
  const bad = apiFixture(async () => Response.json({ status: "generated" })).api;
  await assert.rejects(bad.verify(), { code: "proxy-response" });
});
