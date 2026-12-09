import { calculateAuraRating, mean } from "../shared/engine.js";
import { ID, MATCH_ID } from "../shared/api-routes.js";

export function number(value) {
  if (typeof value === "string" && value.trim() !== "") value = Number(value);
  return Number.isFinite(value) ? value : null;
}

function metric(value) {
  const n = number(value);
  return n !== null && n >= 0 ? n : null;
}

export function timestamp(value) {
  const n = metric(value);
  if (!n) return null;
  return n < 10_000_000_000 ? n * 1000 : n;
}

export function mapKey(name) {
  return typeof name === "string" ? name.toLowerCase().replace(/^de_/, "").replace(/[^a-z0-9]/g, "") : "";
}

function fromScore(value) {
  const score = typeof value === "string" && /^\s*(\d+)\s*[/:-]\s*(\d+)\s*$/.exec(value);
  return score ? Number(score[1]) + Number(score[2]) : null;
}

function result(stats) {
  if ([1, "1", true].includes(stats?.Result)) return true;
  if ([0, "0", false].includes(stats?.Result)) return false;
  return null;
}

function line(stats, { rounds, won } = {}) {
  const kills = metric(stats.Kills);
  const deaths = metric(stats.Deaths);
  const adr = metric(stats.ADR ?? stats["Average Damage per Round"]);
  const hs = metric(stats["Headshots %"]);
  const values = {
    kills, deaths, adr, hs: hs <= 100 ? hs : null, headshots: metric(stats.Headshots),
    rounds: rounds ?? (metric(stats.Rounds) || fromScore(stats.Score ?? stats["Final Score"])),
    won: won ?? result(stats)
  };
  return { ...values, rating: calculateAuraRating(values) };
}

function combine(lines, won) {
  const complete = key => lines.every(stats => Number.isFinite(stats[key]));
  const total = key => complete(key) ? lines.reduce((sum, stats) => sum + stats[key], 0) : null;
  const rounds = total("rounds");
  const kills = total("kills");
  const headshots = total("headshots");
  const adr = rounds > 0 && complete("adr")
    ? lines.reduce((sum, stats) => sum + stats.adr * stats.rounds, 0) / rounds : null;
  const hs = headshots !== null && kills > 0 ? 100 * headshots / kills :
    lines.length === 1 ? lines[0].hs : null;
  const values = { kills, deaths: total("deaths"), rounds, adr, hs, won };
  return { ...values, rating: calculateAuraRating(values) };
}

export function historyEntries(payload) {
  const entries = (payload?.items ?? []).filter(item => MATCH_ID.test(item.match_id) &&
    (!item.status || String(item.status).toUpperCase() === "FINISHED") && timestamp(item.finished_at));
  return entries.sort((a, b) => b.finished_at - a.finished_at);
}

export function normalizeHistory(payload, history = []) {
  const lookup = new Map(history.map(item => [item.match_id, item]));
  const predecessors = new Map(history.map((item, index) => [item.match_id, history[index + 1]?.match_id]));
  const groups = new Map();
  for (const { stats } of payload?.items ?? []) {
    const id = stats?.["Match Id"];
    if (!MATCH_ID.test(id ?? "")) continue;
    const games = groups.get(id) ?? new Map();
    const key = String(stats["Match Round"] ?? mapKey(stats.Map));
    if (!games.has(key)) games.set(key, stats);
    groups.set(id, games);
  }
  const matches = [];
  for (const [id, group] of groups) {
    const rows = [...group.values()];
    const [first] = rows;
    const known = lookup.get(id);
    const played = matchMapsPlayed(known);
    const wins = rows.filter(row => result(row) === true).length;
    const losses = rows.filter(row => result(row) === false).length;
    const seriesLength = number(known?.best_of ?? first["Best Of"]);
    const complete = played ? rows.length === played : seriesLength > 1
      ? Math.max(wins, losses) >= Math.ceil(seriesLength / 2) : true;
    const won = wins + losses === rows.length && wins !== losses ? wins > losses : null;
    const date = timestamp(known?.finished_at) ?? timestamp(first["Match Finished At"]);
    const maps = rows.map(row => ({ map: mapKey(row.Map), won: result(row) }));
    const stats = complete ? combine(rows.map(row => line(row)), won) : line({});
    matches.push({
      ...stats, id, date, maps, previousId: predecessors.get(id),
      elo: complete ? metric(first["Elo"] ?? first.ELO) : null,
      eloDelta: complete ? number(first["Elo Change"] ?? first["ELO Change"] ?? first["Elo Delta"]) : null
    });
  }
  return matches.sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
}

function matchMapsPlayed(match) {
  if (number(match?.best_of) === 1) return 1;
  const a = metric(match?.results?.score?.faction1);
  const b = metric(match?.results?.score?.faction2);
  return a !== null && b !== null && a + b > 0 && a + b <= 5 ? a + b : null;
}

export function normalizeMatch(payload) {
  const teams = ["faction1", "faction2"].map(key => {
    const team = payload?.teams?.[key];
    const players = team?.roster ?? team?.players ?? [];
    return {
      key, id: team?.faction_id ?? team?.team_id, name: team?.name,
      players: players.flatMap(player => {
        const id = player.player_id ?? player.id;
        return ID.test(id ?? "") && typeof player.nickname === "string"
          ? [{ id, nickname: player.nickname, elo: metric(player.faceit_elo),
            avatar: typeof player.avatar === "string" ? player.avatar : undefined }] : [];
      })
    };
  });
  const pick = payload?.voting?.map?.pick;
  return {
    id: payload?.match_id, game: payload?.game, teams,
    finished: String(payload?.status).toUpperCase() === "FINISHED",
    terminal: ["FINISHED", "CANCELLED", "ABORTED"].includes(String(payload?.status).toUpperCase()),
    date: timestamp(payload?.finished_at), winner: payload?.results?.winner,
    expectedMaps: matchMapsPlayed(payload),
    map: Array.isArray(pick) && pick.length === 1 ? mapKey(pick[0]) : ""
  };
}

export function normalizeMatchStats(payload, match) {
  const maps = payload?.rounds ?? [];
  if (!maps.length || (match.expectedMaps && match.expectedMaps !== maps.length)) return {};
  const totals = new Map();
  const owners = new Map(match.teams.flatMap(team => team.players.map(player => [player.id, team])));
  for (const map of maps) {
    const perMap = new Map();
    const rounds = metric(map.round_stats?.Rounds) || fromScore(map.round_stats?.Score ?? map.round_stats?.["Final Score"]);
    const winner = map.round_stats?.Winner;
    const mapWinner = winner && map.teams?.find(team => team.team_id === winner);
    for (const team of map.teams ?? []) {
      for (const player of team.players ?? []) {
        const id = player.player_id;
        if (!owners.has(id)) continue;
        if (perMap.has(id)) return {};
        const won = mapWinner ? team === mapWinner : null;
        perMap.set(id, line(player.player_stats ?? {}, { rounds, won }));
      }
    }
    for (const [id, stats] of perMap) {
      if (!totals.has(id)) totals.set(id, []);
      totals.get(id).push(stats);
    }
  }
  const results = {};
  for (const [id, lines] of totals) {
    if (lines.length !== maps.length) continue;
    const team = owners.get(id);
    const winner = match.teams.find(entry => match.winner && [entry.key, entry.id].includes(match.winner));
    const won = winner ? winner === team : mean(lines.map(stats =>
      typeof stats.won === "boolean" ? Number(stats.won) : null));
    const resolved = typeof won === "boolean" ? won :
      lines.every(stats => typeof stats.won === "boolean") && won !== 0.5 ? won > 0.5 : null;
    results[id] = { id, ...combine(lines, resolved) };
  }
  return results;
}

export function mapEvidence(payload) {
  const mapStats = {};
  for (const segment of payload?.segments ?? []) {
    if (String(segment.type).toLowerCase() !== "map") continue;
    const map = mapKey(segment.label);
    const n = metric(segment.stats?.Matches);
    const rate = metric(segment.stats?.["Win Rate %"]);
    if (map && n > 0 && rate !== null && rate <= 100 && (!mapStats[map] || n > mapStats[map].n)) {
      mapStats[map] = { n, wins: n * rate / 100 };
    }
  }
  return mapStats;
}
