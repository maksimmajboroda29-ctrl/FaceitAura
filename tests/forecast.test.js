import assert from "node:assert/strict";
import test from "node:test";
import { normalizeHistory } from "../extension/background/normalize.js";
import { FaceitApi } from "../extension/background/api.js";
import { createService } from "../extension/background/service.js";
import { eloForecast, HORIZONS, targetProbability } from "../extension/shared/elo-forecast.js";
import { DEFAULTS } from "../extension/shared/config.js";
import { playerId, matchRows, room, scoreboard, finishedId } from "./fixtures.mjs";

test("ELO Forecast builds ordered scenarios and target odds at all three horizons", () => {
  const matches = normalizeHistory(matchRows());
  const model = eloForecast(2020, matches);
  assert.deepEqual(model.estimated, { win: false, loss: false });
  assert.equal(model.evidence.changes, 22);
  assert.equal(model.steps.length, 21);
  for (const horizon of HORIZONS) {
    const point = model.steps[horizon];
    assert.ok(point.lower < point.expected && point.upper > point.expected);
    assert.ok(point.increase > 0 && point.increase < 1);
    assert.equal(targetProbability(point, 2021), point.increase);
    assert.ok(targetProbability(point, 2100) < targetProbability(point, 2020));
    assert.equal(targetProbability(point, 50_000), 0);
    assert.equal(targetProbability(point, 0), null);
  }
});

test("Recent form changes projection and sparse deltas are marked as assumptions", () => {
  const create = winner => Array.from({ length: 30 }, (_, index) => ({ won: index < 5 ? winner :
    index >= 25 ? !winner : index % 2 === 0 }));
  const strong = eloForecast(1200, create(true));
  const weak = eloForecast(1200, create(false));
  assert.deepEqual(strong.estimated, { win: true, loss: true });
  assert.equal(strong.evidence.changes, 0);
  assert.ok(strong.steps[10].increase > weak.steps[10].increase);
  assert.equal(eloForecast(null, create(true)).steps, null);
  assert.equal(eloForecast(1200, create(true).slice(0, 7)).steps, null);
  const partial = create(true).map(game => ({ ...game, eloDelta: game.won ? 14 : null }));
  assert.deepEqual(eloForecast(1200, partial).estimated, { win: false, loss: true });
});

test("ELO Forecast skips unnecessary history, and seasonal calibration has no numeric ELO", async () => {
  const calls = [];
  let level = 0;
  const service = createService({ get: async path => {
    calls.push(path);
    if (path.startsWith("/players?")) return {
      player_id: playerId(), nickname: "MyPlayer", games: { cs2: { faceit_elo: 2020, skill_level: level } }
    };
    if (path.endsWith("/games/cs2/stats?limit=100")) return matchRows(0, 34);
    throw Error("Unexpected history request");
  } }, {});
  const signal = new AbortController().signal;
  const calibrating = await service.personal("MyPlayer", signal);
  assert.equal(calibrating.player.level, null);
  assert.equal(calibrating.player.elo, null);
  assert.equal(calibrating.forecast.steps, null);
  assert.equal(calibrating.auraCount, 30);
  assert.equal(calls.length, 2);
  level = 7;
  const ready = await service.personal("MyPlayer", signal);
  assert.equal(ready.player.level, 7);
  assert.equal(ready.player.elo, 2020);
  assert.ok(ready.forecast.steps);
  assert.equal(calls.length, 4);
});

test("Finished room does not fetch 30-match history for disabled statistics and form", async () => {
  const calls = [];
  const service = createService({ get: async path => {
    calls.push(path);
    return path.endsWith("/stats") ? { rounds: [] } : room(finishedId);
  } }, {});
  const signal = new AbortController().signal;
  await service.room(finishedId, "MyPlayer", { rating: true, statistics: false, form: false }, signal, () => {});
  assert.deepEqual(calls, ["/matches/" + finishedId, "/matches/" + finishedId + "/stats"]);
});

test("Opening the results tab directly fetches only match metadata and final stats", async () => {
  const calls = [];
  const service = createService({ get: async path => {
    calls.push(path);
    return path.endsWith("/stats") ? scoreboard() : room(finishedId);
  } }, {});
  const signal = new AbortController().signal;
  const result = await service.room(finishedId, "MyPlayer", DEFAULTS, signal, () => {}, "", false, "scoreboard");
  assert.deepEqual(calls, ["/matches/" + finishedId, "/matches/" + finishedId + "/stats"]);
  assert.equal(result.mvp, playerId());
  assert.equal(result.view, "scoreboard");
  assert.equal(result.rivalCoverage, null);
  assert.equal(result.teams[0].players[0].cardSummary, null);
});

test("A cold Render proxy reports warming and gates parallel fetches until ready", async () => {
  const calls = [];
  const api = new FaceitApi({ connection: { proxy: "https://test.onrender.com/faceit", revision: 1 },
    cache: { read: async () => null, write: async () => {} }, spacing: 0, fetcher: async url => {
      calls.push(url);
      return calls.length === 1 ? new Response("Starting", { status: 503, headers: { "Retry-After": "3" } }) : Response.json({ ok: true });
    } });
  const paths = ["/players/" + playerId(), "/players/" + playerId(1)];
  const warming = await Promise.allSettled(paths.map(path => api.get(path)));
  assert.equal(calls.length, 1);
  assert.ok(warming.every(entry => entry.reason?.code === "warming" && entry.reason.retryAt > Date.now()));
  api.retryAt = Date.now() - 1;
  await Promise.all(paths.map(path => api.get(path)));
  assert.equal(calls.length, 3);
});
