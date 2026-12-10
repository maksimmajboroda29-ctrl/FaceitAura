import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { allowedEndpoint } from "../extension/shared/api-routes.js";
import { ApiError } from "../extension/background/api.js";
import { buildRecords, recordChanges } from "../extension/background/personal-records.js";
import { createRecordsReader } from "../extension/background/records-reader.js";
import { createService } from "../extension/background/service.js";
import { createProxy } from "../proxy/server.mjs";
import { finishedId, matchRows, playerId, room, roomId, scoreboard } from "./fixtures.mjs";

const player = { id: playerId(), nickname: "MyPlayer" };
const path = "/players/" + player.id;
const viewerPath = () => path + "/history?game=cs2&from=0&limit=100";
const statsPath = path + "/games/cs2/stats?limit=100";

test("History cursors remain constrained to the official CS2 endpoints", () => {
  assert.ok(allowedEndpoint(viewerPath() + "&to=1788000000"));
  assert.ok(allowedEndpoint(statsPath + "&to=1788000000000"));
  for (const request of [viewerPath() + "&to=1&to=2", statsPath + "&offset=100",
    statsPath + "&to=2026-12-10", path + "/history?game=csgo&from=0&limit=100&to=1788000000"]) {
    assert.equal(allowedEndpoint(request), false);
  }
});

test("The local proxy carries both archive cursors, coalesces repeats and keeps its client quota", async t => {
  const calls = [];
  const proxy = createProxy({ key: "test-key", perClient: 4, fetcher: async url => {
    calls.push(new URL(url).pathname + new URL(url).search);
    return Response.json({ items: [] });
  } });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => { proxy.closeAllConnections(); proxy.close(); });
  const root = "http://127.0.0.1:" + proxy.address().port + "/faceit";
  const rival = viewerPath() + "&to=1788000000";
  const records = statsPath + "&to=1788000000000";
  const replies = await Promise.all([fetch(root + rival), fetch(root + rival), fetch(root + records)]);
  assert.ok(replies.every(reply => reply.ok));
  assert.equal(replies[2].headers.get("Cache-Status"), "FaceitAura; fwd=uri-miss");
  const cached = await fetch(root + records);
  assert.equal(cached.headers.get("Cache-Status"), "FaceitAura; hit");
  assert.deepEqual(calls.sort(), ["/data/v4" + records, "/data/v4" + rival].sort());
  const limited = await fetch(root + records);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("Retry-After")) > 0);
});

test("An upstream 429 blocks additional upstream requests for its Retry-After window", async t => {
  let sent = 0;
  const proxy = createProxy({ key: "test-key", fetcher: async () => {
    sent++;
    return Response.json({}, { status: 429, headers: { "Retry-After": "15" } });
  } });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => { proxy.closeAllConnections(); proxy.close(); });
  const base = "http://127.0.0.1:" + proxy.address().port + "/faceit";
  const first = await fetch(base + viewerPath());
  const blocked = await fetch(base + statsPath);
  assert.equal(first.status, 429);
  assert.equal(blocked.status, 429);
  assert.equal(first.headers.get("Retry-After"), "15");
  assert.ok(Number(blocked.headers.get("Retry-After")) > 0);
  assert.equal(sent, 1);
});

test("Rival follows the cursor only until 100 distinct verified CS2 matches", async () => {
  const now = Math.floor(Date.now() / 1000);
  const archived = index => ({ ...room(finishedId), game_id: "cs2", game_mode: "5v5",
    finished_at: now - 90 - index * 40, match_id: "1-abcdef12-0000-4000-8000-" + String(index).padStart(12, "0") });
  const first = [archived(0), ...Array.from({ length: 98 }, (_, i) => archived(i + 1)), archived(98)];
  const cursor = first.at(-1).finished_at;
  const calls = [];
  const service = createService({ get: async path => {
    calls.push(path);
    if (path.startsWith("/players?")) return { player_id: player.id, nickname: player.nickname };
    if (path.startsWith("/matches/")) return room();
    if (path === viewerPath()) return { items: first };
    assert.equal(path, viewerPath() + "&to=" + cursor);
    return { items: [archived(98), archived(99), archived(100)] };
  } }, {});
  const result = await service.room(roomId, player.nickname, { rival: true }, new AbortController().signal, () => {});
  assert.equal(result.rivalCoverage.matches, 100);
  assert.equal(result.teams[0].players[1].rival.encounters.length, 100);
  assert.equal(calls.length, 4);
});

test("Aura Rival only downloads the viewer's history, counts dated ID matches once and reports partial coverage", async () => {
  const visited = { ...room(finishedId), game_mode: "5v5", teams_size: 5 };
  const missing = { ...visited, match_id: finishedId.replace(/2$/, "8"), teams: {} };
  const differentMode = { ...visited, match_id: finishedId.replace(/2$/, "9"), game_mode: "2v2" };
  const calls = [];
  const service = createService({ get: async route => {
    calls.push(route);
    if (route === "/matches/" + roomId) return room();
    if (route.startsWith("/players?nickname=")) return { player_id: player.id, nickname: player.nickname };
    assert.equal(route, viewerPath());
    return { items: [visited, missing, visited, differentMode] };
  } }, {});
  const model = await service.room(roomId, player.nickname, { rival: true }, new AbortController().signal, () => {});
  assert.equal(calls.length, 3);
  assert.deepEqual(model.rivalCoverage, { matches: 1, unverified: 1, limited: false, error: undefined });
  const ally = model.teams[0].players[1].rival;
  assert.equal(ally.allyLosses, 1);
  assert.equal(ally.encounters[0].id, finishedId);
  assert.equal(ally.encounters[0].won, false);
  assert.equal(model.teams[1].players[0].rival.opposed, 1);
});

test("History records paginate and deduplicate pages, publish progress, and keep MVP counts verified", async () => {
  const allRows = matchRows(0, 103).items;
  const calls = [];
  const events = [];
  const api = { get: async route => {
    calls.push(route);
    if (route === viewerPath()) return { items: [] };
    if (route === statsPath) return { items: allRows.slice(0, 100) };
    if (route.startsWith(statsPath + "&to=")) return { items: allRows.slice(99) };
    if (route.endsWith("/stats")) return scoreboard();
    throw new ApiError("not-found");
  } };
  const read = createRecordsReader(api, async () => player, viewerPath);
  const result = await read(player.nickname, "all", false, new AbortController().signal, event => events.push(event));
  assert.deepEqual(events.filter(event => event.stage === "history").map(event => event.recordCoverage.matches), [100, 103]);
  assert.equal(result.recordCoverage.matches, 103);
  assert.equal(result.recordCoverage.mvpChecked, 103);
  assert.equal(calls.length, 106);
  assert.equal(result.entries.assists.value, 11);
  assert.ok(result.entries.highest.date && result.entries.highest.maps.length === 1);
  assert.equal(result.entries.mvps.value, 103);
  assert.equal(Object.keys(result.entries).length, 9);
});

test("Legacy proxy and rate limits yield honest partial records and archive progress can be cancelled", async () => {
  const rows = matchRows(0, 100).items;
  const controller = new AbortController();
  let mvpRequests = 0;
  const api = { get: async route => {
    if (route === statsPath) return { items: rows };
    if (route === viewerPath()) return { items: [] };
    if (route.startsWith(statsPath + "&to=")) throw new ApiError("not-found");
    mvpRequests++;
    throw new ApiError("rate", 250_000);
  } };
  const read = createRecordsReader(api, async () => player, viewerPath);
  const result = await read(player.nickname, "all", false, new AbortController().signal, () => {});
  assert.equal(result.archiveLimited, true);
  assert.equal(result.error.retryAt, 250_000);
  assert.equal(result.entries.mvps, null);
  assert.equal(mvpRequests, 3);
  await assert.rejects(read(player.nickname, "all", false, controller.signal, () => controller.abort()), { name: "AbortError" });
  assert.equal(mvpRequests, 3);
});

test("Personal record notifications survive a reread and do not repeat across filters", () => {
  const older = { kills: { value: 20, id: roomId, date: 10 } };
  const newest = { kills: { value: 30, id: finishedId, date: 20 } };
  const baseline = recordChanges({}, older, { period: 30, latest: 10, notify: true });
  assert.deepEqual(baseline.improved, []);
  const second = recordChanges(baseline.stored, older, { period: 100, latest: 10, notify: true });
  const event = recordChanges(second.stored, newest, { period: 30, latest: 20, notify: true });
  assert.deepEqual(event.improved, ["kills"]);
  const restored = JSON.parse(JSON.stringify(event.stored));
  assert.deepEqual(recordChanges(restored, newest, { period: 100, latest: 20, notify: true }).improved, []);
  assert.equal(buildRecords([{ elo: 0 }], [], player.id).peak, null);
});
