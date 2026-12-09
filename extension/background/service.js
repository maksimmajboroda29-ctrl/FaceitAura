import { ID, MATCH_ID, NICKNAME } from "../shared/api-routes.js";
import { summarize, matchMvp, mean } from "../shared/engine.js";
import {
  historyEntries, mapEvidence, normalizeHistory, normalizeMatch, normalizeMatchStats, number, timestamp
} from "./normalize.js";
import { ApiError, ROOM_TTL } from "./api.js";

const DAY = 86_400_000;
const HISTORY_WINDOW = 90 * DAY;
const HISTORY_LIMIT = 50;
const MVP_LIMIT = 20;
const startsAt = () => Math.floor((Date.now() - HISTORY_WINDOW) / DAY) * DAY / 1000;
const playerPath = id => "/players/" + id;



function faction(item, playerId) {
  for (const [key, team] of Object.entries(item?.teams ?? {})) {
    const members = team.players ?? team.roster ?? [];
    if (members.some(player => (player.player_id ?? player.id) === playerId)) return key;
  }
  return null;
}

export function rivalry(history, self, rival) {
  const output = { together: 0, allyWins: 0, allyLosses: 0, opposed: 0, wins: 0, losses: 0, last: null };
  for (const match of history) {
    const ours = faction(match, self);
    const theirs = faction(match, rival);
    if (!ours || !theirs) continue;
    const key = match.results?.winner;
    const winner = Object.keys(match.teams ?? {}).find(team => key &&
      [team, match.teams[team].team_id, match.teams[team].faction_id].includes(key));
    if (ours === theirs) {
      output.together += 1;
      if (winner) output[winner === ours ? "allyWins" : "allyLosses"] += 1;
    } else {
      output.opposed += 1;
      if (winner) output[winner === ours ? "wins" : "losses"] += 1;
    }
    output.last = Math.max(output.last ?? 0, timestamp(match.finished_at) ?? 0) || null;
  }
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

function firstError(results) {
  const codes = results.filter(result => result.status === "rejected").map(result => result.reason);
  return codes.find(error => ["rate", "forbidden", "unauthorized", "no-api"].includes(error?.code)) ?? codes[0];
}

function report(error) {
  return error?.code ? { code: error.code, retryAt: error.retryAt } : { code: "unavailable" };
}

export function createService(api, records) {
  const get = (path, signal, ttl) => api.get(path, { signal, ttl });
  const profile = async (nickname, signal) => {
    if (!NICKNAME.test(nickname ?? "")) throw new ApiError("nickname");
    const data = await get("/players?nickname=" + encodeURIComponent(nickname), signal);
    if (!ID.test(data?.player_id ?? "")) throw new ApiError("not-found");
    return { id: data.player_id, nickname: data.nickname, elo: number(data.games?.cs2?.faceit_elo) };
  };
  const history = (id, signal) => get(playerPath(id) + "/history?game=cs2&from=" +
    startsAt() + "&limit=" + HISTORY_LIMIT, signal).then(historyEntries);
  const stats = (id, signal) => get(playerPath(id) + "/games/cs2/stats?limit=100", signal);

  async function finishedStats(match, signal) {
    const recentlyFinished = !match.date || Date.now() - match.date < 15 * 60_000;
    const data = await get("/matches/" + match.id + "/stats", signal, recentlyFinished ? ROOM_TTL : undefined);
    const lines = normalizeMatchStats(data, match);
    const mvp = matchMvp(lines, match.teams.flatMap(team => team.players.map(player => player.id)));
    return { lines, mvp };
  }

  async function room(id, nickname, settings, signal, publish) {
    if (!MATCH_ID.test(id ?? "")) throw new ApiError("invalid");
    const data = await get("/matches/" + id, signal, ROOM_TTL);
    const match = normalizeMatch(data);
    if (match.game !== "cs2") throw new ApiError("invalid");
    const model = { ...match, playerCount: match.teams.reduce((sum, team) => sum + team.players.length, 0) };
    publish({ ...model, loading: true });
    const needsRecent = settings.statistics || settings.predict || settings.form || settings.rating ||
      (!match.finished && settings.borealis);
    const needsFinal = match.finished && (settings.rating || settings.borealis || settings.mvp);
    const needsHistory = settings.predict && !match.finished;
    const self = settings.rival && nickname ? profile(nickname, signal).then(async me => ({
      me, history: (await history(me.id, signal)).filter(entry => entry.match_id !== id)
    })) : Promise.resolve(null);
    const final = needsFinal ? finishedStats(match, signal) : Promise.resolve(null);
    const errors = [];

    const enrich = async (player, team) => {
      const path = playerPath(player.id);
      const responses = await Promise.allSettled([
        (settings.statistics || settings.predict) && player.elo === null ? get(path, signal) : null,
        needsRecent ? stats(player.id, signal) : null,
        needsHistory ? get(path + "/stats/cs2", signal) : null,
        needsHistory ? history(player.id, signal) : null
      ]);
      const error = firstError(responses);
      if (error) errors.push({ status: "rejected", reason: error });
      const [details, recent, lifetime, previous] = responses.map(response => response.value);
      const withoutCurrent = previous?.filter(entry => entry.match_id !== id) ?? [];
      const matches = normalizeHistory(recent, withoutCurrent).filter(entry => entry.id !== id);
      return {
        ...player, elo: player.elo ?? number(details?.games?.cs2?.faceit_elo),
        avatar: player.avatar || (typeof details?.avatar === "string" ? details.avatar : undefined),
        summary: summarize(matches), maps: mapEvidence(lifetime),
        synergy: needsHistory ? teamwork(withoutCurrent, player.id, team.players) : null
      };
    };

    const enriched = Promise.all(match.teams.map(async team => ({
      ...team, players: await Promise.all(team.players.map(player => enrich(player, team)))
    })));
    const responses = await Promise.allSettled([enriched, final, self]);
    signal.throwIfAborted();
    const [teams, end, viewer] = responses.map(response => response.value);
    const error = firstError([...responses, ...errors]);
    return {
      ...model,
      teams: (teams ?? match.teams).map(team => ({
        ...team, players: team.players.map(player => ({
          ...player, final: end?.lines[player.id],
          rival: viewer && viewer.me.id !== player.id
            ? rivalry(viewer.history, viewer.me.id, player.id) : null
        }))
      })),
      mvp: end?.mvp, finalReady: Boolean(end?.mvp), error: error ? report(error) : null,
      rivalCoverage: viewer ? { from: startsAt() * 1000, to: Date.now(), matches: viewer.history.length } : null
    };
  }

  async function personal(nickname, wantRecords, signal) {
    const player = await profile(nickname, signal);
    const requests = await Promise.allSettled([stats(player.id, signal), history(player.id, signal)]);
    signal.throwIfAborted();
    const [raw, visited] = requests.map(response => response.value);
    const error = firstError(requests);
    if (!raw && !visited && error) throw error;
    const recent = normalizeHistory(raw, visited);
    const data = {
      player, matches: recent.slice(0, HISTORY_LIMIT), summary: summarize(recent),
      error: error ? report(error) : null
    };
    if (!wantRecords) return data;

    const sample = visited?.slice(0, MVP_LIMIT) ?? [];
    const verified = await Promise.allSettled(sample.map(async item => {
      let match = normalizeMatch(item);
      if (!match.finished || match.teams.some(team => team.players.length === 0)) {
        match = normalizeMatch(await get("/matches/" + item.match_id, signal));
      }
      if (!match.finished) return null;
      const stats = await finishedStats(match, signal);
      return stats.mvp ? { id: item.match_id, winner: stats.mvp, date: match.date } : null;
    }));
    signal.throwIfAborted();
    const checked = verified.map(result => result.value).filter(Boolean);
    const mvpError = firstError(verified);
    const entries = buildRecords(data.matches, checked, player.id);
    const improved = await records.update(player.id, entries);
    return {
      ...data, entries, improved,
      recordCoverage: { matches: data.matches.length, mvpMatches: sample.length, mvpChecked: checked.length },
      error: mvpError ? report(mvpError) : data.error
    };
  }

  return { room, personal, profile };
}

export function buildRecords(matches, checked, playerId) {
  const max = key => {
    const best = matches.reduce((record, match) =>
      Number.isFinite(match[key]) && (!record || match[key] > record.value)
        ? { value: match[key], id: match.id } : record, null);
    return best;
  };
  let streak = null;
  let count = 0;
  for (const game of [...matches].reverse()) {
    count = game.won === true ? count + 1 : 0;
    if (typeof game.won === "boolean" && (!streak || count > streak.value)) {
      streak = { value: count, id: count ? game.id : null };
    }
  }
  const titles = checked.filter(match => match.winner === playerId);
  return {
    peak: max("elo"), best: max("rating"), highest: max("adr"), kills: max("kills"), streak,
    mvps: checked.length ? { value: titles.length, id: titles[0]?.id } : null
  };
}
