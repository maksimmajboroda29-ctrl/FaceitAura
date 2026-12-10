export const CATEGORIES = Object.freeze([
  { min: 1, name: "Terrible", color: "#FF202C" },
  { min: 3, name: "Bad", color: "#FF5323" },
  { min: 4, name: "Below Average", color: "#FFDA26" },
  { min: 5, name: "Average", color: "#D7E83A" },
  { min: 6, name: "Good", color: "#A0F52B" },
  { min: 7, name: "Really Great", color: "#39FF45", glow: 1 },
  { min: 8, name: "Amazing Performance", color: "#39FF45", glow: 2 },
  { min: 9, name: "Donk???", color: "#BD55FF", glow: 3 }
]);

export function clamp(value, min = 1, max = 10) {
  return Math.max(min, Math.min(max, value));
}

export function calculateAuraRating({ kills, deaths, rounds, adr, won }) {
  if (
    ![kills, deaths, rounds, adr].every(Number.isFinite) ||
    rounds <= 0 || kills < 0 || deaths < 0 || adr < 0 ||
    typeof won !== "boolean"
  ) return null;

  const kr = kills / rounds;
  const kd = kills / Math.max(1, deaths);
  const krScore = clamp(5.5 + (kr - 0.7) * 14);
  const adrScore = clamp(5.5 + (adr - 75) * 0.14);
  const kdScore = clamp(5.5 + Math.log(Math.max(0.05, kd)) * 6);
  const resultModifier = won ? 0.10 : -0.10;
  const rating = clamp(krScore * 0.40 + adrScore * 0.40 + kdScore * 0.20 + resultModifier);
  return Math.round(rating * 100) / 100;
}

export function category(rating) {
  if (!Number.isFinite(rating) || rating < 1 || rating > 10) return null;
  return CATEGORIES.findLast(entry => rating >= entry.min);
}

export function mean(values) {
  const valid = values.filter(Number.isFinite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
}

function ratio(top, bottom, floor = 1) {
  if (!Number.isFinite(top) || !Number.isFinite(bottom)) return null;
  return top / Math.max(floor, bottom);
}

export function outcomes(matches) {
  return matches.filter(match => typeof match.won === "boolean").map(match => Number(match.won));
}

export function summarizeRecent(recent) {
  return {
    games: recent.length,
    kills: mean(recent.map(match => match.kills)),
    kd: mean(recent.map(match => ratio(match.kills, match.deaths))),
    kr: mean(recent.map(match => match.rounds > 0 ? ratio(match.kills, match.rounds) : null)),
    adr: mean(recent.map(match => match.adr)),
    hs: mean(recent.map(match => match.hs)),
    winrate: mean(outcomes(recent)),
    results: recent.slice(0, 5).map(match => match.won)
  };
}

export function summarize(matches) {
  const recent = matches.slice(0, 20);
  const rated = matches.filter(match => Number.isFinite(match.rating)).slice(0, 20);
  const aura = mean(rated.map(match => match.rating));
  return {
    ...summarizeRecent(recent),
    aura: aura === null ? null : Math.round(aura * 100) / 100,
    auraCount: rated.length,
    form: analyzeForm(recent)
  };
}

export function eloChanges(matches) {
  const changes = [];
  for (let i = 0; i < matches.length; i += 1) {
    const game = matches[i];
    const previous = matches[i + 1];
    const inferred = game.previousId && game.previousId === previous?.id &&
      Number.isFinite(game.elo) && Number.isFinite(previous.elo)
      ? game.elo - previous.elo : null;
    const value = game.eloDelta ?? inferred;
    if (Number.isFinite(value) && typeof game.won === "boolean") changes.push({ value, won: game.won });
  }
  return changes;
}

export function analyzeForm(recent) {
  const hasRating = match => Number.isFinite(match.rating);
  const latest = recent.slice(0, 5).filter(hasRating);
  const baseline = recent.slice(5, 20).filter(hasRating);
  const recentAura = mean(latest.map(match => match.rating));
  const baselineAura = mean(baseline.map(match => match.rating));
  const recentAdr = mean(latest.map(match => match.adr));
  const baselineAdr = mean(baseline.map(match => match.adr));
  const changes = eloChanges(recent);
  const deltas = changes.map(change => change.value);
  const eloDelta = deltas.length ? deltas.reduce((sum, delta) => sum + delta, 0) : null;
  const winrate = mean(outcomes(recent.slice(0, 5)));
  let state = null;
  if (latest.length >= 3 && baseline.length >= 3) {
    const adrTrend = recentAdr === null || baselineAdr === null ? 0 : clamp((recentAdr - baselineAdr) / 20, -1, 1);
    const winTrend = winrate === null ? 0 : (winrate - 0.5) * 2;
    const eloTrend = deltas.length < 3 ? 0 : clamp(eloDelta / (deltas.length * 20), -1, 1);
    const trend = recentAura - baselineAura + 0.15 * (adrTrend + winTrend + eloTrend);
    state = trend >= 0.35 ? "Improving" : trend <= -0.35 ? "Declining" : "Stable";
  }
  return {
    state, recentAura, recentAdr, baselineAdr, winrate, eloDelta, eloCount: deltas.length,
    points: recent.map(match => match.rating).reverse()
  };
}

export function matchMvp(players, rosterIds) {
  if (rosterIds.length !== 10 || new Set(rosterIds).size !== 10) return null;
  const entries = rosterIds.map(id => players[id]);
  if (!entries.every(entry => entry &&
    [entry.rating, entry.adr, entry.kills, entry.rounds].every(Number.isFinite) &&
    entry.rounds > 0)) return null;
  entries.sort((a, b) => b.rating - a.rating || b.adr - a.adr ||
    b.kills / b.rounds - a.kills / a.rounds || a.id.localeCompare(b.id));
  return entries[0].id;
}
