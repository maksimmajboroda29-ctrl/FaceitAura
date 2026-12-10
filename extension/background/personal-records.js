export const RECORD_PERIODS = [30, 100, "all"];

const withMatch = (value, game) => ({ value, id: game?.id ?? null, date: game?.date ?? null,
  maps: [...new Set(game?.maps?.map(entry => entry.map).filter(Boolean) ?? [])] });

export const mvpRecord = (titles, verified) => verified ? withMatch(titles.length, titles[0]) : null;

export function recordChanges(account, entries, { period, latest, notify }) {
  const previous = account.periods?.[period] ?? {};
  const maxima = { ...previous.maxima };
  const notified = new Set(account.notified ?? []);
  const improved = [];
  for (const [metric, entry] of Object.entries(entries)) {
    if (!entry || !Number.isFinite(entry.value)) continue;
    const fingerprint = [metric, entry.id, entry.value].join(":");
    if (notify && !notified.has(fingerprint) && Number.isFinite(maxima[metric]) &&
      entry.value > maxima[metric] && entry.date > previous.latest) {
      improved.push(metric);
      notified.add(fingerprint);
    }
    maxima[metric] = Math.max(maxima[metric] ?? entry.value, entry.value);
  }
  const periods = { ...account.periods, [period]: { maxima, latest: Math.max(previous.latest ?? 0, latest) } };
  return { stored: { periods, notified: [...notified].slice(-100) }, improved };
}

export function buildRecords(matches, checked, playerId) {
  const maximum = read => {
    let best = null;
    let covered = 0;
    for (const match of matches) {
      const value = read(match);
      if (!Number.isFinite(value)) continue;
      covered++;
      if (!best || value > best.value) best = withMatch(value, match);
    }
    return best ? { ...best, covered } : null;
  };
  let streak = null;
  let current = 0;
  for (const game of [...matches].reverse()) {
    current = game.won === true ? current + 1 : 0;
    if (typeof game.won === "boolean" && (!streak || current > streak.value)) {
      streak = withMatch(current, current ? game : null);
    }
  }
  const titles = checked.filter(match => match.winner === playerId);
  return {
    peak: maximum(match => match.elo > 0 ? match.elo : null), best: maximum(match => match.rating),
    kills: maximum(match => match.kills), highest: maximum(match => match.adr),
    kd: maximum(match => Number.isFinite(match.kills) && Number.isFinite(match.deaths) ? match.kills / Math.max(1, match.deaths) : null),
    kr: maximum(match => Number.isFinite(match.kills) && match.rounds > 0 ? match.kills / match.rounds : null),
    assists: maximum(match => match.assists), streak: streak && { ...streak, covered: matches.filter(match => typeof match.won === "boolean").length },
    mvps: mvpRecord(titles, checked.length)
  };
}
