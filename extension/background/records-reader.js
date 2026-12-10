import { ID } from "../shared/api-routes.js";
import { matchMvp } from "../shared/engine.js";
import { ApiError, ROOM_TTL } from "./api.js";
import { historyEntries, mapKey, normalizeHistory, normalizeMatch, normalizeMatchStats, timestamp } from "./normalize.js";
import { buildRecords, mvpRecord, RECORD_PERIODS } from "./personal-records.js";

const DAY = 86_400_000;
const PAGE = 100;
const errorInfo = error => ({ code: error?.code ?? "unavailable", retryAt: error?.retryAt });
const roomPath = id => "/matches/" + id;

function matchList(rows, history, playerId) {
  const matches = new Map(normalizeHistory({ items: rows }, history).filter(game => game.date).map(game => [game.id, game]));
  for (const item of history) {
    const match = normalizeMatch(item);
    if (!match.finished || !match.date) continue;
    const own = match.teams.find(team => team.players.some(player => player.id === playerId));
    const winner = match.teams.find(team => match.winner && [team.id, team.key].includes(match.winner));
    const recorded = matches.get(match.id);
    matches.set(match.id, {
      id: match.id, date: match.date, ...recorded,
      won: winner && own ? winner === own : recorded?.won ?? null,
      maps: recorded?.maps?.some(entry => entry.map) ? recorded.maps : match.map ? [{ map: match.map }] : []
    });
  }
  return [...matches.values()].sort((a, b) => b.date - a.date);
}

function rosterFromStats(payload) {
  return (payload?.rounds?.[0]?.teams ?? []).map(team => ({ id: team.team_id, players: (team.players ?? [])
    .filter(player => ID.test(player.player_id ?? "")).map(player => ({ id: player.player_id })) }));
}

export function createRecordsReader(api, profile, viewerPath, records) {
  async function verifyMvp(game, known, signal) {
    let match = known && normalizeMatch(known);
    const stats = await api.get(roomPath(game.id) + "/stats", { signal, spacing: 750,
      ttl: Date.now() - game.date > DAY ? 7 * DAY : ROOM_TTL });
    if (!match?.expectedMaps && !game.complete) {
      match = normalizeMatch(await api.get(roomPath(game.id), { signal, spacing: 750 }));
      if (!match.finished || match.game !== "cs2" || !match.expectedMaps) return null;
    }
    const teams = match?.teams.every(team => team.players.length === 5) ? match.teams : rosterFromStats(stats);
    if (teams.length !== 2 || teams.some(team => team.players.length !== 5)) return null;
    const dto = { teams, expectedMaps: match?.expectedMaps ?? game.maps.length, winner: match?.winner };
    const lines = normalizeMatchStats(stats, dto);
    const winner = matchMvp(lines, teams.flatMap(team => team.players.map(player => player.id)));
    if (!winner) return null;
    const maps = (stats.rounds ?? []).map(row => ({ map: mapKey(row.round_stats?.Map) }));
    return { id: game.id, date: game.date, maps: maps.some(entry => entry.map) ? maps : game.maps, winner };
  }

  return async function readRecords(nickname, requestedPeriod, notify, signal, publish) {
    const period = RECORD_PERIODS.includes(requestedPeriod) ? requestedPeriod : 30;
    const limit = period === "all" ? Infinity : period;
    const player = await profile(nickname, signal);
    const route = "/players/" + player.id + "/games/cs2/stats?limit=100";
    const [raw, visited] = await Promise.allSettled([
      api.get(route, { signal }), api.get(viewerPath(player.id), { signal })
    ]);
    signal.throwIfAborted();
    const dataError = response => response.status === "rejected" ? response.reason :
      !Array.isArray(response.value?.items) ? new ApiError("proxy-response") : null;
    const statsError = dataError(raw);
    const historyError = dataError(visited);
    if (statsError && historyError) throw statsError;
    const history = historyError ? [] : historyEntries(visited.value);
    const known = new Map(history.map(item => [item.match_id, item]));
    const rows = statsError ? [] : [...raw.value.items];
    const titles = [];
    let checked = 0;
    let matches = matchList(rows, history, player.id).slice(0, limit);
    let best = buildRecords(matches, [], player.id);
    let error = statsError ? errorInfo(statsError) : null;
    let archiveLimited = false;
    let attempted = 0;
    let stage = "history";
    let eligible = [];
    const result = (improved = []) => ({ player, period, stage, entries: { ...best, mvps: mvpRecord(titles, checked) }, improved,
      error, archiveLimited, recordCoverage: { matches: matches.length, mvpMatches: eligible.length,
        mvpChecked: checked, attempted } });
    publish(result());
    let batch = rows;
    // Include rows on the boundary and let normalization deduplicate overlapping maps.
    let lastCursor = Infinity;
    while (batch.length >= PAGE && (period === "all" || matches.filter(game => game.complete).length < limit)) {
      signal.throwIfAborted();
      const dates = batch.map(row => timestamp(row?.stats?.["Match Finished At"])).filter(Boolean);
      const cursor = dates.length ? Math.min(...dates) : Infinity;
      if (cursor >= lastCursor) { archiveLimited = true; break; }
      try {
        const older = await api.get(route + "&to=" + cursor, { signal, spacing: 750 });
        if (!Array.isArray(older?.items)) throw new ApiError("proxy-response");
        batch = older.items;
        rows.push(...batch);
        matches = matchList(rows, history, player.id).slice(0, limit);
        best = buildRecords(matches, [], player.id);
        lastCursor = cursor;
        publish(result());
      } catch (failure) {
        signal.throwIfAborted();
        if (["not-found", "invalid"].includes(failure?.code)) archiveLimited = true;
        else error = errorInfo(failure);
        break;
      }
    }
    eligible = matches.filter(game => game.fiveVsFive || known.has(game.id) &&
      normalizeMatch(known.get(game.id)).teams.every(team => team.players.length === 5));
    stage = "mvp";
    publish(result());
    for (let offset = 0; offset < eligible.length; offset += 3) {
      signal.throwIfAborted();
      const settled = await Promise.allSettled(eligible.slice(offset, offset + 3)
        .map(game => verifyMvp(game, known.get(game.id), signal)));
      signal.throwIfAborted();
      const transient = settled.find(entry => entry.status === "rejected" &&
        !["not-found", "invalid"].includes(entry.reason?.code));
      attempted += settled.length;
      for (const entry of settled) {
        if (entry.status !== "fulfilled" || !entry.value) continue;
        checked++;
        if (entry.value.winner === player.id) titles.push(entry.value);
      }
      publish(result());
      if (transient) { error ??= errorInfo(transient.reason); break; }
    }
    stage = "done";
    if (error || archiveLimited || !matches.length || !records?.update) return result();
    const entries = result().entries;
    if (checked !== eligible.length) delete entries.mvps;
    const improved = await records.update(player.id, entries, { period, latest: matches[0].date, notify, signal });
    return result(improved);
  };
}
