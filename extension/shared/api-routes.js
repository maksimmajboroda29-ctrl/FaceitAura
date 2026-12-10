export const API_ORIGIN = "https://open.faceit.com";
export const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const MATCH_ID = /^\d+-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const NICKNAME = /^[\w-]{1,32}$/;
const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const matches = new RegExp("^/matches/\\d+-" + uuid + "(?:/stats)?$", "i");
const players = new RegExp("^/players/" + uuid + "(/games/cs2/stats|/stats/cs2|/history)?$", "i");

export function allowedEndpoint(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return false;
  const url = new URL(API_ORIGIN + path);
  if (url.pathname + url.search !== path || url.hash) return false;
  const query = url.searchParams;
  if (new Set(query.keys()).size !== [...query.keys()].length) return false;
  if (url.pathname === "/players") {
    return query.size === 1 && NICKNAME.test(query.get("nickname") ?? "");
  }
  if (matches.test(url.pathname)) return query.size === 0;
  const player = players.exec(url.pathname);
  if (!player) return false;
  const limit = query.get("limit");
  const until = query.get("to");
  if (player[1] === "/history") {
    return (until === null ? query.size === 3 : query.size === 4 && /^\d{1,10}$/.test(until)) && query.get("game") === "cs2" &&
      /^\d{1,10}$/.test(query.get("from") ?? "") && /^(?:[1-9]\d?|100)$/.test(limit ?? "");
  }
  if (player[1] === "/games/cs2/stats") {
    return (until === null ? query.size === 1 : query.size === 2 && /^\d{13}$/.test(until)) &&
      /^(?:[1-9]\d?|100)$/.test(limit ?? "");
  }
  return query.size === 0;
}
