import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "../extension/background/api.js";
import { predictionStore } from "../extension/background/predictions.js";
import { createService } from "../extension/background/service.js";
import { finishedId, matchRows, players, room, roomId, scoreboard } from "./fixtures.mjs";

function memoryPredictions() {
  const rows = new Map();
  let queue = Promise.resolve();
  return predictionStore({
    read: async (_, id) => rows.get(id), write: async (_, id, entry) => rows.set(id, entry),
    serialize: callback => { const next = queue.then(callback); queue = next.catch(() => {}); return next; }
  });
}

test("Locking a forecast restores the last real pre-match snapshot and rejects late writes", async () => {
  const predictions = memoryPredictions();
  await predictions.save(roomId, { a: 60, observedAt: 10 });
  await predictions.save(roomId, { a: 60, observedAt: 15 });
  await predictions.save(roomId, { a: 70, observedAt: 30 });
  assert.equal((await predictions.lock(roomId, 20)).a, 60);
  assert.equal((await predictions.lock(roomId, 20)).observedAt, 10);
  assert.equal((await predictions.save(roomId, { a: 80, observedAt: 40 })).forecast.a, 60);
  assert.equal(await predictions.lock(finishedId, null), null);
  assert.equal((await predictions.save(finishedId, { a: 55, observedAt: 5 })).forecast, null);
});

test("Prediction service filters current and future results, respects calibration and never backfills a finished room", async () => {
  const predictions = memoryPredictions();
  const requests = [];
  let current = { ...room(), teams: structuredClone(room().teams) };
  const started = Date.now();
  for (const team of Object.values(current.teams)) {
    for (const [index, player] of team.roster.entries()) {
      if (index === 0) player.faceit_elo = 0;
      else player.game_skill_level = 0; // The profile endpoint can still hold the previous season's positive ELO.
    }
  }
  const dataFor = path => {
    requests.push(path);
    if (path === "/matches/" + current.match_id) return current;
    if (path.includes("/history?")) return { items: [] };
    const index = players.findIndex(player => path.includes(player.player_id));
    if (index < 0) throw new ApiError("not-found");
    assert.match(path, /\/games\/cs2\/stats\?limit=100$/);
    const { items } = matchRows(index);
    const duplicate = (id, date) => ({ stats: { ...items[0].stats, "Match Id": id,
      "Match Finished At": date, Kills: "500", ADR: "500", Map: "de_anubis" } });
    return { items: [...items, duplicate(roomId, started - 1000), duplicate(finishedId, started + 60_000)] };
  };
  const service = createService({ get: async path => dataFor(path) }, {}, predictions);
  const settings = { predict: true };
  const run = (id, map) => service.room(id, "", settings, new AbortController().signal, () => {}, map);
  const first = await run(roomId, "anubis");
  assert.equal(first.phase, "prematch");
  assert.ok(first.forecast.a > 50);
  for (const key of ["elo", "map"]) {
    const factor = first.forecast.factors.find(entry => entry.key === key);
    assert.deepEqual(factor.observed, [null, null]);
    assert.equal(factor.effective, 0);
  }
  assert.equal(requests.length, 21);
  assert.equal(requests.some(path => path.endsWith("/stats/cs2")), false);
  current = { ...current, status: "ONGOING" };
  const frozen = await run(roomId, "mirage");
  assert.equal(frozen.phase, "closed");
  assert.deepEqual(frozen.forecast, first.forecast);
  assert.equal(requests.length, 22);
  current = room(finishedId);
  assert.equal((await run(finishedId, "mirage")).forecast, null);
  assert.equal(requests.length, 23);
});

test("Unavailable room API cannot produce a forecast or start player requests", async () => {
  const requests = [];
  const service = createService({ get: async path => {
    requests.push(path);
    throw new ApiError("unavailable");
  } }, {}, memoryPredictions());
  await assert.rejects(service.room(roomId, "", { predict: true }, new AbortController().signal, () => {}),
    { code: "unavailable" });
  assert.deepEqual(requests, ["/matches/" + roomId]);
});

test("Roster cards keep rolling CS2 5v5 statistics and include a newly finished match only once", async () => {
  const calls = [];
  let status = "READY";
  const finishedRoom = room(finishedId);
  let historyUpdated = false;
  const api = { get: async path => {
    calls.push(path);
    if (path === "/matches/" + roomId) return { ...room(), status };
    if (path === "/matches/" + finishedId) return finishedRoom;
    if (path === "/matches/" + finishedId + "/stats") return scoreboard();
    const source = matchRows(0, 34);
    source.items[0].stats["Game Mode"] = "2v2";
    source.items[1].stats.Game = "csgo";
    source.items[2].stats["Match Finished At"] = Date.now() + 60_000;
    source.items[3].stats["Match Id"] = roomId;
    if (historyUpdated) source.items.unshift({ stats: {
      ...source.items[4].stats, "Match Id": finishedId, "Match Finished At": finishedRoom.finished_at,
      Kills: "35", Deaths: "4", Rounds: "24", ADR: "130", Result: "0"
    } });
    return source;
  } };
  const service = createService(api, {});
  const settings = { statistics: true, showKills: true, showAura: true };
  const run = id => service.room(id, "", settings, new AbortController().signal, () => {});
  const before = await run(roomId);
  assert.equal(before.teams[0].players[0].cardSummary.games, 30);
  assert.equal(before.teams[0].players[0].cardSummary.kills, 25);
  assert.equal(before.teams[0].players[0].cardAura.count, 20);
  assert.equal(calls.length, 11);
  status = "ONGOING";
  const ongoing = await run(roomId);
  assert.deepEqual(ongoing.teams[0].players[0].cardSummary, before.teams[0].players[0].cardSummary);
  assert.deepEqual(ongoing.teams[0].players[0].cardAura, before.teams[0].players[0].cardAura);
  calls.length = 0;
  const after = await run(finishedId);
  assert.equal(after.teams[0].players[0].final.kills, 35);
  assert.equal(after.teams[0].players[0].cardSummary.games, 30);
  assert.equal(after.teams[0].players[0].cardSummary.kills, (29 * 25 + 35) / 30);
  assert.equal(calls.length, 12);
  assert.equal(calls.filter(path => path.includes("/games/cs2/stats")).length, 10);
  historyUpdated = true;
  const updated = await run(finishedId);
  assert.equal(updated.teams[0].players[0].cardSummary.kills, after.teams[0].players[0].cardSummary.kills);
});
