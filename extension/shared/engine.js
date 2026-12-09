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

export function summarize(matches) {
  const recent = matches.slice(0, 20);
  const rated = matches.filter(match => Number.isFinite(match.rating)).slice(0, 20);
  const aura = mean(rated.map(match => match.rating));
  return {
    games: recent.length,
    kills: mean(recent.map(match => match.kills)),
    kd: mean(recent.map(match => ratio(match.kills, match.deaths))),
    kr: mean(recent.map(match => match.rounds > 0 ? ratio(match.kills, match.rounds) : null)),
    adr: mean(recent.map(match => match.adr)),
    hs: mean(recent.map(match => match.hs)),
    winrate: mean(outcomes(recent)),
    results: recent.slice(0, 5).map(match => match.won),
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

function factor(a, b, scale) {
  if (a.length === 0 || b.length === 0) return null;
  const coverage = team => mean(team.map(metric => metric ? metric.coverage : 0));
  const reliability = Math.min(coverage(a), coverage(b));
  if (!reliability) return null;
  const average = team => mean(team.filter(Boolean).map(metric => metric.value));
  return { edge: Math.tanh((average(a) - average(b)) / scale), reliability };
}

export function predictTeams(a, b) {
  const factors = [
    [0.35, "elo", 350], [0.30, "aura", 2], [0.20, "map", 0.30],
    [0.10, "form", 0.45], [0.05, "synergy", 0.55]
  ];
  let weightedEdge = 0;
  let weights = 0;
  let reliability = 0;
  for (const [weight, key, scale] of factors) {
    const signal = factor(a.map(player => player[key]), b.map(player => player[key]), scale);
    if (!signal) continue;
    weightedEdge += weight * signal.edge;
    weights += weight;
    reliability += weight * signal.reliability;
  }
  const confidence = reliability >= 0.8 ? "High Confidence" :
    reliability >= 0.5 ? "Medium Confidence" : "Low Confidence";
  if (reliability < 0.24) return { a: null, b: null, confidence };
  const advantage = 350 * (weightedEdge / weights) * reliability;
  const magnitude = Math.round(Math.abs(advantage));
  const tenths = 500 + Math.sign(advantage) * magnitude;
  return { a: tenths / 10, b: (1000 - tenths) / 10, confidence };
}

export function forecastElo(current, matches, horizon) {
  if (![5, 10, 20].includes(horizon) || !Number.isFinite(current)) return null;
  const recent = matches.slice(0, 50);
  const results = outcomes(recent);
  const wins = results.reduce((sum, result) => sum + result, 0);
  const changes = eloChanges(recent);
  const positive = changes.filter(change => change.won).map(change => change.value);
  const negative = changes.filter(change => !change.won).map(change => change.value);
  if (positive.length < 2 || negative.length < 2) return null;

  // A Beta(6, 6) prior adds uncertainty about opponents and shrinks short samples.
  const alpha = wins + 6;
  const beta = results.length - wins + 6;
  const pWin = alpha / (alpha + beta);
  const gain = mean(positive);
  const loss = mean(negative);
  const maxChange = Math.max(...changes.map(change => Math.abs(change.value)));
  const stepSize = Math.max(1, Math.ceil(maxChange / 30));
  // Bounded ELO buckets keep the observed-delta distribution tractable.
  const kernel = values => {
    const counts = new Map();
    for (const value of values) {
      const bucket = Math.sign(value) * Math.round(Math.abs(value) / stepSize);
      counts.set(bucket, (counts.get(bucket) ?? 0) + 1 / values.length);
    }
    return counts;
  };
  const kernels = [kernel(negative), kernel(positive)];
  // Integrate the win rate by tracking the number of simulated wins.
  let byWins = [new Map([[0, 1]])];
  for (let game = 0; game < horizon; game += 1) {
    const next = Array.from({ length: game + 2 }, () => new Map());
    for (const [won, scores] of byWins.entries()) {
      const chance = (alpha + won) / (alpha + beta + game);
      for (const [delta, mass] of scores) {
        for (const [win, options] of kernels.entries()) {
          const target = next[won + win];
          for (const [step, weight] of options) {
            const total = delta + step;
            target.set(total, (target.get(total) ?? 0) + mass * weight * (win ? chance : 1 - chance));
          }
        }
      }
    }
    byWins = next;
  }
  const distribution = new Map();
  for (const scores of byWins) {
    for (const [delta, mass] of scores) distribution.set(delta, (distribution.get(delta) ?? 0) + mass);
  }
  const ordered = [...distribution].sort(([a], [b]) => a - b);
  let accumulated = 0;
  let lower = null;
  let upper = null;
  let increase = 0;
  for (const [delta, mass] of ordered) {
    if (delta > 0) increase += mass;
    accumulated += mass;
    if (accumulated >= 0.1) lower ??= current + delta * stepSize;
    if (accumulated >= 0.9) upper ??= current + delta * stepSize;
  }
  const change = Math.round(horizon * (pWin * gain + (1 - pWin) * loss));
  return {
    expected: current + change, change, increase: clamp(increase, 0, 1),
    lower, upper, samples: changes.length
  };
}

export function predictionInputs(team, map) {
  return team.players.map(player => {
    const summary = player.summary;
    const elo = player.elo;
    const mapStats = player.maps?.[map];
    const result = summary?.results.filter(value => typeof value === "boolean");
    const synergy = player.synergy;
    return {
      elo: Number.isFinite(elo) ? { value: elo, coverage: 1 } : null,
      aura: Number.isFinite(summary?.aura) ? {
        value: 5.5 + (summary.aura - 5.5) * (Number.isFinite(elo)
          ? clamp(1 + (elo - 1800) / 2400, 0.45, 1.2) : 0.65),
        coverage: summary.auraCount / 20 * (Number.isFinite(elo) ? 1 : 0.55)
      } : null,
      map: mapStats ? { value: (mapStats.wins + 4) / (mapStats.n + 8), coverage: Math.min(1, mapStats.n / 15) } : null,
      form: result?.length ? {
        value: (result.filter(Boolean).length + 2) / (result.length + 4), coverage: result.length / 5
      } : null,
      synergy
    };
  });
}
