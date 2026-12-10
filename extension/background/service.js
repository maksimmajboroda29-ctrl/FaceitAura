import { ID, MATCH_ID, NICKNAME } from "../shared/api-routes.js";
import { summarize, summarizeRecent, matchMvp, mean } from "../shared/engine.js";
import { eloForecast } from "../shared/elo-forecast.js";
import { predictTeams } from "../shared/predict.js";
import { CARD_METRICS } from "../shared/config.js";
import {
  historyEntries, mapKey, normalizeHistory, normalizeMatch, normalizeMatchStats, number, timestamp
} from "./normalize.js";
import { ApiError, PREDICTION_ROOM_TTL, ROOM_TTL } from "./api.js";
import { createRecordsReader } from "./records-reader.js";
export { buildRecords } from "./personal-records.js";

const DAY = 86_400_000;
const HISTORY_WINDOW = 90 * DAY;
const HISTORY_LIMIT = 50;
const startsAt = () => Math.floor((Date.now() - HISTORY_WINDOW) / DAY) * DAY / 1000;
const playerPath = id => "/players/" + id;
const rosterKey = teams => JSON.stringify(teams.map(team => team.players.map(player => player.id).sort()));
const tenPlayers = teams => teams.every(team => team.players.length === 5) &&
  new Set(teams.flatMap(team => team.players.map(player => player.id))).size === 10;

function faction(item, playerId) {
  for (const [key, team] of Object.entries(item?.teams ?? {})) {
    const members = team.players ?? team.roster ?? [];
    if (members.some(player => (player.player_id ?? player.id) === playerId)) return key;
  }
  return null;
}

export function rivalry(history, self, rival) {
  const output = { together: 0, allyWins: 0, allyLosses: 0, opposed: 0, wins: 0, losses: 0, last: null, encounters: [] };
  for (const match of history) {
    const ours = faction(match, self);
    const theirs = faction(match, rival);
    if (!ours || !theirs) continue;
    const key = match.results?.winner;
    const winner = Object.keys(match.teams ?? {}).find(team => key &&
      [team, match.teams[team].team_id, match.teams[team].faction_id].includes(key));
    const date = timestamp(match.finished_at);
    const won = winner ? winner === ours : null;
    output.encounters.push({ id: match.match_id, date, together: ours === theirs, won });
    if (ours === theirs) {
      output.together += 1;
      if (winner) output[winner === ours ? "allyWins" : "allyLosses"] += 1;
    } else {
      output.opposed += 1;
      if (winner) output[winner === ours ? "wins" : "losses"] += 1;
    }
    output.last = Math.max(output.last ?? 0, date ?? 0) || null;
  }
  output.encounters.sort((a, b) => b.date - a.date);
  return output.together || output.opposed ? output : null;
}

function teamwork(history, id, team) {
  const members = team.filter(player => player.id !== id);
  const withRoster = history.filter(item => faction(item, id));
  if (!withRoster.length || !members.length) return null;
  const rates = members.map(player => {
    const shared = withRoster.filter(match => faction(match, id) === faction(match, player.id));
    return 1 - Math.exp(-shared.length / 3);
  });
  return { value: mean(rates), coverage: Math.min(1, withRoster.length / 12) };
}

function opponentEdge(match, id) {
  const ours = faction(match, id);
  const [allies, enemies] = [true, false].map(same => Object.entries(match?.teams ?? {})
    .filter(([key]) => (key === ours) === same).flatMap(([, team]) => team.players ?? team.roster ?? [])
    .map(player => number(player.skill_level ?? player.game_skill_level)));
  if (!ours || allies.length !== 5 || enemies.length !== 5 ||
    [...allies, ...enemies].some(level => !(level >= 1 && level <= 10))) return null;
  return mean(enemies) - mean(allies);
}

function evidence(matches, history, player, team, cutoff) {
  const previous = history.filter(entry => timestamp(entry.finished_at) < cutoff);
  const byId = new Map(previous.map(entry => [entry.match_id, entry]));
  const dated = matches.filter(entry => entry.date && entry.date < cutoff);
  const lastTwenty = dated.slice(0, 20);
  const maps = {};
  for (const entry of dated) {
    for (const { map, won } of entry.maps) {
      if (!/^[a-z][a-z0-9]{1,24}$/.test(map) || Object.hasOwn(Object.prototype, map) || typeof won !== "boolean") continue;
      const sample = maps[map] ??= { n: 0, wins: 0 };
      sample.n += 1;
      sample.wins += Number(won);
    }
  }
  return { maps, synergy: teamwork(previous.slice(0, 20), player.id, team.players),
    form: lastTwenty.slice(0, 5).flatMap(entry => typeof entry.won === "boolean" ? [entry.won] : []),
    ratings: lastTwenty.filter(entry => Number.isFinite(entry.rating)).map(entry => ({
      rating: entry.rating, opponentEdge: opponentEdge(byId.get(entry.id), player.id)
    })) };
}

function firstError(results) {
  const codes = results.filter(result => result.status === "rejected").map(result => result.reason);
  return codes.find(error => ["rate", "forbidden", "unauthorized", "no-api"].includes(error?.code)) ?? codes[0];
}

function report(error) {
  return error?.code ? { code: error.code, retryAt: error.retryAt } : { code: "unavailable" };
}

function cardHistory(history, match, final, cutoff) {
  const dated = history.filter(entry => entry.complete && entry.fiveVsFive && entry.date && entry.date <= cutoff);
  const matches = dated.filter(entry => entry.id !== match.id || match.finished);
  if (match.finished && final && tenPlayers(match.teams) && match.date && match.date <= cutoff &&
    !matches.some(entry => entry.id === match.id)) {
    matches.push({ ...final, id: match.id, date: match.date });
    matches.sort((a, b) => b.date - a.date);
  }
  return summarizeRecent(matches.slice(0, 30));
}

export function createService(api, records, predictions) {
  const get = (path, signal, ttl) => api.get(path, { signal, ttl });
  const profileData = async (nickname, signal) => {
    if (typeof nickname !== "string" || !NICKNAME.test(nickname)) throw new ApiError("nickname");
    const data = await get("/players?nickname=" + encodeURIComponent(nickname), signal);
    if (!ID.test(data?.player_id ?? "")) throw new ApiError("not-found");
    return data;
  };
  const profile = async (nickname, signal) => {
    const data = await profileData(nickname, signal);
    const game = data.games?.cs2;
    const elo = number(game?.faceit_elo);
    const level = number(game?.skill_level);
    const calibrating = elo === 0 || level === 0;
    return { id: data.player_id, nickname: data.nickname, elo: !calibrating && elo > 0 ? elo : null,
      level: !calibrating && level >= 1 && level <= 10 ? level : null, calibrating };
  };
  const history = (id, signal) => get(playerPath(id) + "/history?game=cs2&from=" +
    startsAt() + "&limit=" + HISTORY_LIMIT, signal).then(historyEntries);
  const stats = (id, signal) => get(playerPath(id) + "/games/cs2/stats?limit=100", signal);
  const viewerPath = id => playerPath(id) + "/history?game=cs2&from=0&limit=100";
  const readRecords = createRecordsReader(api, profile, viewerPath, records);
  let olderRivalUnsupportedUntil = 0;

  async function viewerHistory(data, roomId, signal) {
    const me = { id: data.player_id, nickname: data.nickname };
    const path = viewerPath(me.id);
    const sample = new Map();
    let before = 0;
    let unverified = 0;
    let limited = false;
    let error;
    const seen = new Set();
    while (sample.size < 100) {
      if (before && olderRivalUnsupportedUntil > Date.now()) { limited = true; break; }
      let batch;
      try {
        batch = await get(path + (before ? "&to=" + before : ""), signal);
        if (!Array.isArray(batch?.items)) throw new ApiError("proxy-response");
      } catch (failure) {
        signal.throwIfAborted();
        if (before && ["not-found", "invalid"].includes(failure?.code)) {
          olderRivalUnsupportedUntil = Date.now() + 12 * 60_000;
          limited = true;
        } else error = report(failure);
        break;
      }
      const entries = historyEntries(batch);
      for (const entry of entries) {
        if (entry.match_id === roomId || seen.has(entry.match_id)) continue;
        seen.add(entry.match_id);
        if (String(entry.status).toUpperCase() !== "FINISHED" || (entry.game_id ?? entry.game) !== "cs2") continue;
        const mode = String(entry.game_mode ?? "").toLowerCase().replace(/\s/g, "");
        if (mode && mode !== "5v5") continue;
        const lineups = Object.values(entry.teams ?? {}).map(team => team.players ?? team.roster ?? []);
        if (lineups.length === 2 && lineups.some(team => team.length !== 5) && entry.teams_size && Number(entry.teams_size) !== 5) continue;
        const ids = lineups.flat().map(player => player.player_id ?? player.id);
        if (lineups.length !== 2 || lineups.some(team => team.length !== 5) || ids.some(id => !ID.test(id ?? "")) ||
          new Set(ids).size !== 10 || !ids.includes(me.id)) {
          unverified++;
          continue;
        }
        sample.set(entry.match_id, entry);
        if (sample.size === 100) break;
      }
      if (batch.items.length < 100 || sample.size >= 100) break;
      const next = Math.floor((timestamp(entries.at(-1)?.finished_at) ?? 0) / 1000);
      if (!next || before && next >= before) { limited = true; break; }
      before = next;
    }
    return { me, history: [...sample.values()], coverage: { matches: sample.size, unverified, limited, error } };
  }

  async function finishedStats(match, signal) {
    const recentlyFinished = !match.date || Date.now() - match.date < 15 * 60_000;
    const data = await get("/matches/" + match.id + "/stats", signal, recentlyFinished ? ROOM_TTL : undefined);
    const lines = normalizeMatchStats(data, match);
    const mvp = matchMvp(lines, match.teams.flatMap(team => team.players.map(player => player.id)));
    return { lines, mvp };
  }

  async function room(id, nickname, settings, signal, publish, siteMap, refreshRoster = false, view = "overview") {
    if (!MATCH_ID.test(id ?? "")) throw new ApiError("invalid");
    const cutoff = Date.now();
    const path = "/matches/" + id;
    const overview = view !== "scoreboard";
    const predicting = overview && settings.predict;
    let match = normalizeMatch(await get(path, signal, predicting ? (refreshRoster ? 0 : PREDICTION_ROOM_TTL) : ROOM_TTL));
    if (match.game !== "cs2") throw new ApiError("invalid");
    let forecast = null;
    const lock = async confirmed => await predictions?.lock(id, confirmed.startedAt).catch(() => null) ?? null;
    if (predicting && match.phase === "closed") forecast = await lock(match);
    if (predicting && match.phase === "prematch") {
      const saved = await predictions?.load(id).catch(() => null);
      if (saved?.closed) {
        match = { ...match, phase: "closed" };
        forecast = saved.forecast;
      }
    }
    const model = { ...match, view, playerCount: match.teams.reduce((sum, team) => sum + team.players.length, 0) };
    publish({ ...model, forecast, loading: true });
    const needsHistory = predicting && match.phase === "prematch" && tenPlayers(match.teams);
    const rolling = overview && settings.statistics && Object.keys(CARD_METRICS).some(key =>
      key !== "showElo" && key !== "showAura" && settings[key]);
    const showsAura = settings.rating || overview && settings.statistics && settings.showAura;
    const needsRecent = rolling || needsHistory || settings.form || (!match.finished && (showsAura || settings.borealis));
    const wantsFinal = showsAura || settings.borealis || settings.mvp || rolling;
    const needsFinal = match.finished && wantsFinal;
    const wantsRival = overview && settings.rival;
    const identity = wantsRival && nickname ? profileData(nickname, signal) : null;
    const self = identity ? identity.then(data => viewerHistory(data, id, signal)) : Promise.resolve(null);
    const final = needsFinal ? finishedStats(match, signal) : Promise.resolve(null);
    const errors = [];

    const enrich = async (player, team) => {
      const path = playerPath(player.id);
      const needsCurrentElo = settings.statistics && settings.showElo && (match.finished || !player.eloPending);
      const needsPredictionElo = needsHistory && player.elo === null && !player.eloPending;
      const ownData = identity && typeof nickname === "string" && player.nickname.toLowerCase() === nickname.toLowerCase() && (needsHistory || needsCurrentElo)
        ? await identity.catch(() => null) : null;
      const isViewer = ownData?.player_id === player.id;
      const from = startsAt() * 1000;
      const prior = () => isViewer && needsHistory ? get(viewerPath(player.id), signal).then(raw =>
        historyEntries(raw).filter(row => timestamp(row.finished_at) >= from).slice(0, HISTORY_LIMIT)) :
        history(player.id, signal);
      const responses = await Promise.allSettled([
        needsCurrentElo || needsPredictionElo ? isViewer ? ownData : get(path, signal) : null,
        needsRecent ? stats(player.id, signal) : null,
        needsHistory ? prior() : null
      ]);
      const error = firstError(responses);
      if (error) errors.push({ status: "rejected", reason: error });
      const [details, recent, previous] = responses.map(response => response.value);
      const withoutCurrent = previous?.filter(entry => entry.match_id !== id) ?? [];
      const rows = normalizeHistory(recent, withoutCurrent);
      const matches = rows.filter(entry => entry.id !== id);
      const profileElo = number(details?.games?.cs2?.faceit_elo);
      const currentElo = profileElo > 0 && number(details?.games?.cs2?.skill_level) !== 0 ? profileElo : null;
      const auraHistory = matches.filter(entry => entry.complete && entry.fiveVsFive && entry.date && entry.date < cutoff);
      const auraSample = !match.finished && (showsAura || settings.borealis) ? summarize(auraHistory.slice(0, 20)) : null;
      return {
        ...player, elo: player.elo ?? (player.eloPending ? null : (profileElo || null)),
        currentElo: needsCurrentElo ? currentElo : null,
        avatar: player.avatar || (typeof details?.avatar === "string" ? details.avatar : undefined),
        summary: settings.form ? summarize(matches) : null,
        cardAura: auraSample ? { rating: auraSample.aura, count: auraSample.auraCount } : null,
        rows,
        evidence: needsHistory ? evidence(matches, withoutCurrent, player, team, cutoff) : null
      };
    };

    const enriched = overview ? Promise.all(match.teams.map(async team => ({
      ...team, players: await Promise.all(team.players.map(player => enrich(player, team)))
    }))) : Promise.resolve(match.teams);
    const responses = await Promise.allSettled([enriched, final, self]);
    signal.throwIfAborted();
    const [teams, end, viewer] = responses.map(response => response.value);
    let error = firstError([...responses.slice(0, 2), ...errors]);
    let pending = false;
    if (needsHistory && teams) {
      try {
        const confirmed = Date.now() - cutoff < 12_000 ? match : normalizeMatch(await get(path, signal, 0));
        signal.throwIfAborted();
        if (confirmed.phase === "closed") {
          forecast = await lock(confirmed);
          match = confirmed;
          pending = confirmed.finished && wantsFinal;
        } else if (confirmed.phase === "prematch" && rosterKey(confirmed.teams) === rosterKey(teams)) {
          match = confirmed;
          const map = confirmed.map || mapKey(typeof siteMap === "string" ? siteMap.slice(0, 32) : "");
          forecast = { ...predictTeams(teams, map), map, names: confirmed.teams.map(team => team.name),
            roster: rosterKey(confirmed.teams), observedAt: Date.now() };
          if (forecast.a !== null && predictions) {
            try {
              const saved = await predictions.save(id, forecast);
              forecast = saved.forecast;
              match = saved.closed ? { ...confirmed, phase: "closed" } : confirmed;
            } catch { /* A storage failure must not bypass the phase or history checks. */ }
          }
        } else {
          match = confirmed;
          pending = confirmed.phase === "prematch";
        }
      } catch (failure) {
        signal.throwIfAborted();
        error ??= failure;
      }
    }
    return {
      ...model, phase: match.phase, map: match.map, terminal: match.terminal, finished: match.finished,
      forecast, pending,
      teams: (teams ?? match.teams).map(team => ({
        ...team, players: team.players.map(({ evidence, rows, ...player }) => ({
          ...player, final: end?.lines[player.id],
          cardSummary: rolling ? cardHistory(rows ?? [], match, end?.lines[player.id], Date.now()) : null,
          rival: viewer && viewer.me.id !== player.id
            ? rivalry(viewer.history, viewer.me.id, player.id) : null
        }))
      })),
      mvp: end?.mvp, finalReady: Boolean(end?.mvp), error: error ? report(error) : null,
      rivalCoverage: viewer?.coverage ?? (wantsRival ? { matches: 0, error: identity ? report(responses[2].reason) : { code: "nickname" } } : null)
    };
  }

  async function personal(nickname, signal) {
    const player = await profile(nickname, signal);
    const raw = await stats(player.id, signal);
    if (!Array.isArray(raw?.items)) throw new ApiError("proxy-response");
    let recent = normalizeHistory(raw);
    let error = null;
    // The stats page is enough for most accounts. Read roster history only when
    // it can verify game mode or join adjacent historical ELO snapshots.
    if (raw.items.some(({ stats: row }) => row && (!row["Game Mode"] ||
      player.elo !== null && (row.Elo ?? row.ELO) != null &&
      ["Elo Change", "ELO Change", "Elo Delta"].every(key => row[key] == null)))) {
      try {
        const visited = await get(viewerPath(player.id), signal);
        if (!Array.isArray(visited?.items)) throw new ApiError("proxy-response");
        recent = normalizeHistory(raw, historyEntries(visited));
      } catch (failure) { signal.throwIfAborted(); error = report(failure); }
    }
    signal.throwIfAborted();
    const now = Date.now();
    const eligible = recent.filter(match => match.complete && match.fiveVsFive && match.date && match.date <= now);
    const ratings = eligible.slice(0, 30).map(match => match.rating).filter(Number.isFinite);
    return { player, forecast: eloForecast(player.elo, eligible), aura: mean(ratings), auraCount: ratings.length,
      form: summarize(eligible).form, error };
  }

  return { room, personal, profile, records: readRecords };
}
