import { clamp, eloChanges } from "./engine.js";

export const HORIZONS = [5, 10, 20];
export const ASSUMED_DELTA = 25;
const MIN_RESULTS = 8;

function kernel(values, step) {
  const bins = new Map();
  for (const value of values) {
    const bucket = Math.sign(value) * Math.round(Math.abs(value) / step);
    bins.set(bucket, (bins.get(bucket) ?? 0) + 1 / values.length);
  }
  return bins;
}

function distribution(states, current, step, includeTail) {
  const totals = new Map();
  for (const scores of states) {
    for (const [delta, mass] of scores) {
      const elo = Math.max(0, current + delta * step);
      totals.set(elo, (totals.get(elo) ?? 0) + mass);
    }
  }
  const ordered = [...totals].sort(([a], [b]) => a - b);
  const tail = [];
  let total = 0;
  let expected = 0;
  let lower, upper, increase;
  for (const [elo, mass] of [...ordered].reverse()) {
    total += mass;
    expected += elo * mass;
    if (elo > current) increase = total;
    if (total >= .10) upper ??= elo;
    if (total >= .90) lower ??= elo;
    if (includeTail) tail.push([elo, clamp(total, 0, 1)]);
  }
  return { lower, expected: Math.round(expected / total), upper, increase: clamp(increase ?? 0, 0, 1),
    tail: includeTail ? tail.reverse() : undefined };
}

export function eloForecast(current, matches) {
  const recent = matches.slice(0, 50);
  const results = recent.filter(match => typeof match.won === "boolean").length;
  const changes = eloChanges(recent);
  const wins = changes.filter(change => change.won).map(change => change.value);
  const losses = changes.filter(change => !change.won).map(change => change.value);
  const evidence = { results, changes: changes.length, wins: wins.length, losses: losses.length, minimum: MIN_RESULTS };
  if (!Number.isFinite(current) || current <= 0 || results < MIN_RESULTS) return { evidence, steps: null };

  // Wins/losses in the last five matches have a little more influence. The prior
  // shrinks small samples toward even odds instead of treating streaks as certain.
  let alpha = 6;
  let beta = 6;
  for (const [index, match] of recent.entries()) {
    const weight = index < 5 ? 1.6 : 1;
    if (match.won === true) alpha += weight;
    if (match.won === false) beta += weight;
  }
  const estimated = { win: wins.length < 2, loss: losses.length < 2 };
  const positive = estimated.win ? [ASSUMED_DELTA] : wins;
  const negative = estimated.loss ? [-ASSUMED_DELTA] : losses;
  const step = Math.max(1, Math.ceil(Math.max(...positive.concat(negative).map(Math.abs)) / 30));
  const kernels = [kernel(negative, step), kernel(positive, step)];
  const steps = [{ lower: current, expected: current, upper: current }];
  let states = [new Map([[0, 1]])];
  for (let game = 0; game < HORIZONS.at(-1); game++) {
    const next = Array.from({ length: game + 2 }, () => new Map());
    for (const [won, scores] of states.entries()) {
      const winChance = (alpha + won) / (alpha + beta + game);
      for (const [win, options] of kernels.entries()) {
        const probability = win ? winChance : 1 - winChance;
        const target = next[won + win];
        for (const [delta, mass] of scores) {
          for (const [change, weight] of options) {
            const sum = delta + change;
            target.set(sum, (target.get(sum) ?? 0) + mass * weight * probability);
          }
        }
      }
    }
    states = next;
    steps.push(distribution(states, current, step, HORIZONS.includes(game + 1)));
  }
  return { evidence, estimated, assumedChange: ASSUMED_DELTA, steps };
}

export function targetProbability(forecast, goal) {
  if (!forecast?.tail || !Number.isInteger(goal) || goal <= 0) return null;
  return forecast.tail.find(([elo]) => elo >= goal)?.[1] ?? 0;
}
