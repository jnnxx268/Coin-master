import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_BOT_RULES,
  backtestPortfolio,
  calculateEma,
} from "./bot-strategy.mjs";

const createSignalPrices = ({
  startAt = Date.UTC(2026, 0, 1),
  fallingBars = 30,
  risingBars = 21,
  risingStep = 0.8,
} = {}) => {
  const prices = [];
  for (let index = 0; index < fallingBars; index += 1) {
    prices.push([
      startAt + index * 60 * 60 * 1000,
      100 - index * 0.25,
    ]);
  }
  const turningPrice = prices.at(-1)[1];
  for (let index = 1; index <= risingBars; index += 1) {
    prices.push([
      startAt + (fallingBars + index - 1) * 60 * 60 * 1000,
      turningPrice + index * risingStep,
    ]);
  }
  return prices;
};

test("EMA calculator requires complete valid values and seeds with an SMA", () => {
  assert.deepEqual(calculateEma([10, 20, 30, 40], 3), [
    null,
    null,
    20,
    30,
  ]);
  assert.deepEqual(calculateEma([10, 0, 30], 2), []);
  assert.deepEqual(calculateEma([10, 20], 1), []);
});

test("backtest opens on an EMA crossover and closes at the take-profit rule", () => {
  const result = backtestPortfolio(
    [{ id: "bitcoin", symbol: "BTC", prices: createSignalPrices() }],
    { allocatedCapital: 100 },
  );

  assert.equal(result.tradeCount, 1);
  assert.equal(
    result.trades[0].entryTime - result.trades[0].signalTime,
    60 * 60 * 1000,
  );
  assert.equal(result.trades[0].closeReason, "take_profit");
  assert.ok(result.trades[0].realizedPnl > 0);
  assert.equal(result.trades[0].notional, 50);
  assert.equal(result.trades[0].notional * 0.02, 1);
  assert.equal(result.assumptions.length, 6);
});

test("backtest skips a crossover if the next hourly sample is missing", () => {
  const prices = createSignalPrices();
  const baseline = backtestPortfolio(
    [{ id: "bitcoin", prices }],
    { allocatedCapital: 100 },
  );
  const signalTime = baseline.trades[0].signalTime;
  const nextSampleIndex = prices.findIndex(
    ([time]) => time === signalTime + 60 * 60 * 1000,
  );
  assert.notEqual(nextSampleIndex, -1);

  for (let index = nextSampleIndex; index < prices.length; index += 1) {
    prices[index][0] += 60 * 60 * 1000;
  }
  const result = backtestPortfolio(
    [{ id: "bitcoin", prices }],
    { allocatedCapital: 100 },
  );

  assert.equal(result.tradeCount, 0);
});

test("higher-timeframe trend filter waits for enough completed bars", () => {
  const prices = createSignalPrices();
  const unfiltered = backtestPortfolio(
    [{ id: "bitcoin", prices }],
    { allocatedCapital: 100 },
  );
  const filtered = backtestPortfolio(
    [{ id: "bitcoin", prices }],
    {
      allocatedCapital: 100,
      trendFilter: { timeframeHours: 4, emaPeriod: 50 },
    },
  );

  assert.equal(unfiltered.tradeCount, 1);
  assert.equal(filtered.tradeCount, 0);
});

test("backtest deducts per-side fees and adverse slippage", () => {
  const assets = [
    { id: "bitcoin", symbol: "BTC", prices: createSignalPrices() },
  ];
  const noCost = backtestPortfolio(assets, { allocatedCapital: 100 });
  const withCosts = backtestPortfolio(assets, {
    allocatedCapital: 100,
    feePctPerSide: 0.1,
    slippagePctPerSide: 0.1,
  });

  assert.ok(withCosts.realizedPnl < noCost.realizedPnl);
  assert.ok(withCosts.costs.totalFees > 0);
  assert.ok(withCosts.costs.totalSlippageCost > 0);
  assert.equal(withCosts.costs.feePctPerSide, 0.1);
  assert.equal(withCosts.costs.slippagePctPerSide, 0.1);
  assert.throws(
    () => backtestPortfolio(assets, { feePctPerSide: -0.1 }),
    /non-negative/,
  );
});

test("backtest stops allocating beyond remaining account equity", () => {
  const prices = [];
  let time = Date.UTC(2026, 0, 1);
  let price = 100;
  for (let cycle = 0; cycle < 120; cycle += 1) {
    for (let index = 0; index < 30; index += 1) {
      prices.push([time, price]);
      time += 60 * 60 * 1000;
      price *= 1 - 0.0015;
    }
    for (let index = 0; index < 8; index += 1) {
      prices.push([time, price]);
      time += 60 * 60 * 1000;
      price *= 1.01;
    }
    prices.push([time, price]);
    time += 60 * 60 * 1000;
    price *= 0.97;
  }

  const result = backtestPortfolio(
    [{ id: "bitcoin", prices }],
    {
      allocatedCapital: 100,
      feePctPerSide: 0.1,
      slippagePctPerSide: 0.1,
    },
  );

  assert.ok(result.trades.length > 0);
  assert.ok(result.trades.some((trade) => trade.notional < 50));
  assert.ok(100 + result.realizedPnl >= 0);
});

test("backtest enforces abnormal-move and hourly-candle guards", () => {
  const prices = createSignalPrices().slice(0, 37);
  const spikeTime = prices.at(-1)[0];
  prices[prices.length - 1] = [
    spikeTime,
    prices.at(-2)[1] * 1.2,
  ];
  const result = backtestPortfolio(
    [{ id: "bitcoin", prices }],
    { allocatedCapital: 100 },
  );
  assert.equal(result.tradeCount, 0);

  const gap = createSignalPrices().map(([time, price], index) => [
    time + index * 2 * 60 * 60 * 1000,
    price,
  ]);
  assert.equal(
    backtestPortfolio([{ id: "bitcoin", prices: gap }], {
      allocatedCapital: 100,
    }).tradeCount,
    0,
  );
});

test("strategy defaults preserve the approved risk limits", () => {
  assert.deepEqual(DEFAULT_BOT_RULES, {
    fastEmaPeriod: 9,
    slowEmaPeriod: 21,
    stopLossPct: 2,
    takeProfitPct: 4,
    riskPerTradePct: 1,
    dailyLossPausePct: 3,
    abnormalMovePct: 10,
    maxPositions: 3,
  });
});
