const RETENTION = 90 * 86_400_000;

export function predictionStore({ read, write, serialize }) {
  const load = async id => {
    const entry = await read("predictions", id);
    return entry?.expires > Date.now() ? entry : null;
  };
  const put = (id, entry) => write("predictions", id, { ...entry, expires: Date.now() + RETENTION });
  return {
    load,
    save: (id, forecast) => serialize(async () => {
      const entry = await load(id);
      if (entry?.closed) return entry;
      const candidates = entry?.candidates ?? [];
      const previous = candidates.at(-1);
      if (!previous || forecast.observedAt >= previous.observedAt) {
        // Keep the original timestamp for identical inputs, even as the room is polled.
        const comparable = ({ observedAt, ...fields }) => JSON.stringify(fields);
        if (!previous || comparable(previous) !== comparable(forecast)) {
          await put(id, { closed: false, candidates: [...candidates.slice(-31), forecast] });
        }
      }
      return { closed: false, forecast: forecast.observedAt >= (previous?.observedAt ?? 0) ? forecast : previous };
    }),
    lock: (id, startedAt) => serialize(async () => {
      const entry = await load(id);
      if (entry?.closed && (!startedAt || entry.startedAt === startedAt)) return entry.forecast;
      const candidates = entry?.candidates ?? [];
      const forecast = candidates.findLast(candidate => !startedAt || candidate.observedAt < startedAt) ?? null;
      await put(id, { closed: true, startedAt, forecast, candidates });
      return forecast;
    })
  };
}
