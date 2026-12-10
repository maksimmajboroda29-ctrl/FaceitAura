import { clamp, mean } from "./engine.js";

// Keep this configuration independent of the historical features so it can be fitted out of sample.
export const PREDICT_MODEL = {
  factors: {
    elo: { weight: 0.35, scale: 350 }, aura: { weight: 0.30, scale: 2 },
    map: { weight: 0.20, scale: 0.30 }, form: { weight: 0.10, scale: 0.45 },
    synergy: { weight: 0.05, scale: 0.55 }
  },
  slope: 2.8, opponentAdjustment: 0.12
};

function playerMetrics(player, map, adjustment) {
  const evidence = player.evidence;
  const selected = map && evidence?.maps[map];
  const metric = (value, samples, target, raw = value) => Number.isFinite(value) && samples > 0
    ? { value, raw, coverage: Math.min(1, samples / target) } : null;
  const form = evidence?.form ?? [];
  const ratings = evidence?.ratings ?? [];
  const aura = mean(ratings.map(entry => entry.rating));
  return {
    elo: metric(player.elo > 0 ? player.elo : null, 1, 1),
    aura: metric(mean(ratings.map(({ rating, opponentEdge }) =>
      clamp(rating + (opponentEdge ?? 0) * adjustment))), ratings.length, 20, aura),
    map: selected && metric((selected.wins + 3) / (selected.n + 6), selected.n, 12, selected.wins / selected.n),
    form: metric(form.length ? (form.filter(Boolean).length + 1) / (form.length + 2) : null,
      form.length, 5, mean(form.map(Number))),
    synergy: evidence?.synergy ?? null
  };
}

function teamMetric(team, key) {
  const entries = team.map(player => player[key]).filter(Boolean);
  const coverage = entries.reduce((total, entry) => total + entry.coverage, 0) / 5;
  return { count: entries.length, coverage, observed: mean(entries.map(entry => entry.raw ?? entry.value)),
    adjusted: coverage ? entries.reduce((sum, entry) => sum + entry.value * entry.coverage, 0) / (5 * coverage) : null };
}

export function predictTeams(teams, map, config = PREDICT_MODEL) {
  const roster = teams.flatMap(team => team.players.map(player => player.id));
  const complete = teams.length === 2 && teams.every(team => team.players.length === 5) && new Set(roster).size === 10;
  const inputs = teams.map(team => team.players.map(player => playerMetrics(player, map, config.opponentAdjustment)));
  const factors = Object.entries(config.factors).map(([key, { weight, scale }]) => {
    const [a, b] = inputs.map(team => teamMetric(team, key));
    const coverage = complete && a.count >= 3 && b.count >= 3 ? Math.min(a.coverage, b.coverage) : 0;
    return { key, weight, coverage, observed: [a?.observed ?? null, b?.observed ?? null],
      edge: coverage ? Math.tanh((a.adjusted - b.adjusted) / scale) : null };
  });
  const total = factors.reduce((sum, factor) => sum + factor.weight * factor.coverage, 0);
  const confidence = total >= 0.82 ? "High Confidence" : total >= 0.48 ? "Medium Confidence" : "Low Confidence";
  const reasons = factors.map(factor => ({ ...factor,
    effective: total ? factor.weight * factor.coverage / total : 0 }));
  // ELO alone, or a collection of tiny samples, cannot produce a forecast.
  const history = factors.filter(factor => factor.key !== "elo")
    .reduce((sum, factor) => sum + factor.weight * factor.coverage, 0);
  let tenths = null;
  if (total >= 0.22 && history >= 0.12 && factors.some(factor =>
    ["elo", "aura"].includes(factor.key) && factor.coverage >= 0.35)) {
    const edge = reasons.reduce((sum, factor) => sum + factor.effective * (factor.edge ?? 0), 0);
    const logit = config.slope * edge * Math.sqrt(total);
    tenths = 500 + Math.sign(logit) * Math.round(1000 / (1 + Math.exp(-Math.abs(logit))) - 500);
  }
  return { a: tenths === null ? null : tenths / 10, b: tenths === null ? null : (1000 - tenths) / 10,
    confidence, coverage: total, factors: reasons };
}
