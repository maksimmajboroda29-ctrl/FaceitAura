import { calculateAuraRating, matchMvp } from "../shared/engine.js";
import { nativeScoreboard, scoreboardRows } from "./adapter.js";

const teamHeader = "[class*='styles__TeamCard-sc-5837879e-']";

function readNumber(node, percent = false) {
  const raw = node?.textContent.trim().replace(",", ".");
  const text = percent ? raw?.replace(/%$/, "").trim() : raw;
  return /^(?:\d+)(?:\.\d+)?$/.test(text ?? "") ? Number(text) : null;
}

export function readScoreboard() {
  const main = document.querySelector(nativeScoreboard);
  if (!main) return null;
  const rows = scoreboardRows();
  if (rows.length !== 10) return null;
  const tables = new Set(rows.map(({ row }) => row.closest("table")));
  if (tables.size !== 2) return null;
  // FACEIT can render the two tables and both team headings inside the same scroll wrapper.
  const order = [...main.querySelectorAll(teamHeader + ",table")]
    .filter(node => node.matches(teamHeader) && node.getClientRects().length || tables.has(node));
  if (order.length !== 4 || !order[0].matches(teamHeader) || !tables.has(order[1]) ||
    !order[2].matches(teamHeader) || !tables.has(order[3])) return null;
  const tableOrder = [order[1], order[3]];
  const scores = [order[0], order[2]].map(header =>
    [...header.querySelectorAll(":scope > span")].map(readNumber).find(Number.isInteger)
  );
  if (!scores.every(Number.isInteger) || scores[0] === scores[1]) return null;
  const rounds = scores[0] + scores[1];
  if (rounds < 13 || rounds > 200) return null;
  const lines = Object.create(null);
  const groups = tableOrder.map((table, index) => ({
    players: rows.filter(({ row }) => row.closest("table") === table).map(({ row, name, avatar }) => {
      const id = name.toLowerCase();
      const value = key => readNumber(row.querySelector('td[data-column="' + key + '"]'));
      const kills = value("kills");
      const deaths = value("deaths");
      const adr = value("adr");
      const kr = value("kr");
      const won = scores[index] > scores[1 - index];
      // A side-filtered or differently scoped scoreboard must agree with the displayed full round total.
      if (Object.hasOwn(lines, id) || ![kills, deaths].every(Number.isInteger) || !Number.isFinite(kr) ||
        Math.abs(kr - kills / rounds) > 0.005001) return { id, nickname: name };
      const hs = readNumber(row.querySelector('td:is([data-column="hs"],[data-column="hs%"],[data-column="headshot_percent"])'), true);
      const stats = { id, kills, deaths, adr, rounds, won, winrate: Number(won), hs: hs !== null && hs <= 100 ? hs : null };
      const rating = calculateAuraRating(stats);
      if (rating !== null) lines[id] = { ...stats, rating };
      return { id, nickname: name, avatar, final: lines[id] };
    })
  }));
  const ids = groups.flatMap(group => group.players.map(player => player.id));
  if (groups.some(group => group.players.length !== 5)) return null;
  const mvp = matchMvp(lines, ids);
  if (!mvp) return null;
  return { teams: groups, finished: true, terminal: true, mvp, finalReady: true, source: "scoreboard" };
}
