export const createMarketDataCache = ({
  ttlMs = 60_000,
  staleAfterMs = 5 * 60_000,
  maxEntries = 100,
  now = () => Date.now(),
} = {}) => {
  const entries = new Map();
  const pending = new Map();

  const makeResult = (entry, extra = {}) => ({
    ...entry,
    stale: now() - entry.updatedAt > staleAfterMs,
    ...extra,
  });

  return {
    async get(key, loader) {
      const currentTime = now();
      const cached = entries.get(key);
      if (cached && currentTime - cached.updatedAt < ttlMs) {
        return makeResult(cached);
      }

      const existingRequest = pending.get(key);
      if (existingRequest) return existingRequest;

      const request = Promise.resolve()
        .then(loader)
        .then((data) => {
          const entry = { data, updatedAt: now() };
          entries.set(key, entry);
          if (entries.size > maxEntries) {
            const oldestKey = [...entries.entries()].reduce(
              (oldest, [entryKey, value]) =>
                !oldest || value.updatedAt < oldest.updatedAt
                  ? { key: entryKey, updatedAt: value.updatedAt }
                  : oldest,
              null,
            )?.key;
            if (oldestKey !== undefined) entries.delete(oldestKey);
          }
          return makeResult(entry);
        })
        .catch((error) => {
          if (!cached) throw error;
          return makeResult(cached, {
            stale: true,
            error: error?.message || "Market data refresh failed.",
          });
        })
        .finally(() => pending.delete(key));

      pending.set(key, request);
      return request;
    },
  };
};
