export const roomId = "1-9abcdeff-0000-4000-8000-000000000001";
export const finishedId = "1-9abcdeff-0000-4000-8000-000000000002";
export const playerId = (index = 0) => "12345678-0000-4000-8000-" + String(index + 1).padStart(12, "0");
export const profileName = index => index === 0 ? "MyPlayer" : "Player" + index;
export const players = Array.from({ length: 10 }, (_, i) => ({
  player_id: playerId(i), nickname: profileName(i), faceit_elo: i < 5 ? 2200 : 1800
}));
export const teams = {
  faction1: { name: "Team Cedar", faction_id: "team-cedar", roster: players.slice(0, 5) },
  faction2: { name: "Team Stone", faction_id: "team-stone", roster: players.slice(5) }
};

export function room(id = roomId) {
  const finished = id !== roomId;
  return {
    match_id: id, best_of: 1, game: "cs2", teams, status: finished ? "FINISHED" : "READY",
    finished_at: finished ? Math.floor(Date.now() / 1000) - 600 : null,
    ...(finished ? { results: { winner: "faction2", score: { faction1: 0, faction2: 1 } } } : {})
  };
}

export function scoreboard() {
  return {
    rounds: [{
      round_stats: { Rounds: "24", Winner: "team-stone", Map: "de_mirage" },
      teams: Object.values(teams).map(team => ({
        team_id: team.faction_id,
        players: team.roster.map(player => ({
          player_id: player.player_id, player_stats: player.player_id === playerId()
            ? { Kills: "35", Deaths: "4", ADR: "130", Headshots: "25" }
            : { Kills: "17", Deaths: "16", ADR: "77", Headshots: "9" }
        }))
      }))
    }]
  };
}

export function matchRows(index = 0, count = 22) {
  let elo = 2020;
  return {
    items: Array.from({ length: count }, (_, i) => {
      const inferno = i % 2 === 0;
      const won = inferno && index >= 5 ? i % 3 === 0 : i % 3 !== 0;
      const delta = won ? 21 + (i % 3) : -18 + (i % 5);
      const matchId = "1-abcd1234-0000-4000-8000-" + String(i + 1).padStart(12, "0");
      const stats = {
        "Match Id": matchId, "Match Finished At": Date.now() - (i + 1) * 86_400_000,
        Game: "cs2", "Game Mode": "5v5", "Best Of": "1",
        Kills: index < 5 ? "25" : "17", Deaths: "15", Assists: String(i % 12), Rounds: "25", ADR: index < 5 ? "95" : "75",
        "Headshots %": "46", Result: won ? "1" : "0", Map: inferno ? "de_inferno" : "de_mirage",
        Elo: String(elo), "Elo Change": String(delta)
      };
      elo -= delta;
      return { stats };
    })
  };
}

export function routeData(url) {
  const path = url.pathname.replace(/^\/data\/v4/, "");
  if (path === "/players") return {
    player_id: playerId(), nickname: "MyPlayer", games: { cs2: { faceit_elo: players[0].faceit_elo + 100, skill_level: 10 } }
  };
  if (/^\/players\/[^/]+$/.test(path)) {
    const player = players.find(entry => path.endsWith(entry.player_id));
    return player && { ...player, games: { cs2: { faceit_elo: player.faceit_elo + 100, skill_level: 10 } } };
  }
  if (path === "/matches/" + roomId || path === "/matches/" + finishedId) return room(path.split("/")[2]);
  if (/\/matches\/.*\/stats$/.test(path)) return scoreboard();
  if (path.endsWith("/games/cs2/stats")) {
    const index = players.findIndex(player => path.includes(player.player_id));
    return matchRows(index, index === 0 ? 34 : 22);
  }
  if (path.endsWith("/stats/cs2")) {
    const index = players.findIndex(player => path.includes(player.player_id));
    return { segments: [
      { type: "Map", label: "Mirage", stats: { Matches: "35", "Win Rate %": index < 5 ? "64" : "33" } },
      { type: "Map", label: "Inferno", stats: { Matches: "35", "Win Rate %": index < 5 ? "31" : "62" } }
    ] };
  }
  if (path.endsWith("/history")) {
    return { items: [room(finishedId)] };
  }
  return null;
}
