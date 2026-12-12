import test from "node:test";
import assert from "node:assert/strict";
import { createMarketDataCache } from "./market-data-cache.mjs";

test("market cache coalesces requests and returns fresh data inside its TTL", async () => {
  let now = 1_000;
  let calls = 0;
  const cache = createMarketDataCache({
    ttlMs: 100,
    staleAfterMs: 500,
    now: () => now,
  });
  const load = async () => {
    calls += 1;
    return { price: 42 };
  };

  const [first, concurrent] = await Promise.all([
    cache.get("BTC", load),
    cache.get("BTC", load),
  ]);
  now += 50;
  const cached = await cache.get("BTC", load);

  assert.equal(calls, 1);
  assert.deepEqual(first.data, { price: 42 });
  assert.deepEqual(concurrent.data, { price: 42 });
  assert.equal(cached.stale, false);
});

test("market cache serves stale data with a visible refresh error", async () => {
  let now = 1_000;
  const cache = createMarketDataCache({
    ttlMs: 100,
    staleAfterMs: 500,
    now: () => now,
  });

  await cache.get("BTC", async () => ({ price: 42 }));
  now += 600;
  const result = await cache.get("BTC", async () => {
    throw new Error("upstream unavailable");
  });

  assert.deepEqual(result.data, { price: 42 });
  assert.equal(result.stale, true);
  assert.equal(result.error, "upstream unavailable");
});

test("market cache surfaces upstream errors when no previous quote exists", async () => {
  const cache = createMarketDataCache();

  await assert.rejects(
    cache.get("BTC", async () => {
      throw new Error("upstream unavailable");
    }),
    /upstream unavailable/,
  );
});
