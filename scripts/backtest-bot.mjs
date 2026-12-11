import {
  DEFAULT_BOT_RULES,
  backtestPortfolio,
} from "../app/bot-strategy.mjs";

const assets = [
  ["bitcoin", "BTC"],
  ["ethereum", "ETH"],
  ["litecoin", "LTC"],
  ["solana", "SOL"],
  ["binancecoin", "BNB"],
];
const days = 90;
const feePctPerSide = 0.1;
const slippagePctPerSide = 0.1;
const plans = [
  { plan: "starter", allocatedCapital: 20, maxPositions: 1 },
  { plan: "pro", allocatedCapital: 55, maxPositions: 2 },
  { plan: "advanced", allocatedCapital: 180, maxPositions: 3 },
];
const strategies = [
  { name: "baseline_ema_9_21", trendFilter: null },
  {
    name: "candidate_4h_ema50_rising",
    trendFilter: { timeframeHours: 4, emaPeriod: 50 },
  },
];
const wait = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));
const now = Date.now();
const cutoff = now - 60 * 60 * 1000;
const historicalAssets = [];

for (const [id, symbol] of assets) {
  const url = new URL(
    `https://api.coingecko.com/api/v3/coins/${id}/market_chart`,
  );
  url.search = new URLSearchParams({
    vs_currency: "usd",
    days: String(days),
    interval: "hourly",
  }).toString();

  let response;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    response = await fetch(url, { cache: "no-store" });
    if (response.ok) break;
    if (response.status !== 429 && response.status < 500) {
      throw new Error(
        `Could not fetch ${symbol} historical prices (${response.status}).`,
      );
    }
    if (attempt === 2) {
      throw new Error(
        `Could not fetch ${symbol} historical prices after retries (${response.status}).`,
      );
    }
    const retryAfter = Number(response.headers.get("retry-after"));
    await response.body?.cancel();
    await wait(
      Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 60_000)
        : 15_000 * (attempt + 1),
    );
  }
  const data = await response.json();
  if (!Array.isArray(data?.prices)) {
    throw new Error(`Historical price data for ${symbol} was incomplete.`);
  }
  const prices = data.prices.filter(
    (point) =>
      Array.isArray(point) &&
      Number.isFinite(Number(point[0])) &&
      Number.isFinite(Number(point[1])) &&
      Number(point[1]) > 0 &&
      Number(point[0]) <= cutoff,
  );
  if (prices.length < 23) {
    throw new Error(
      `Only ${prices.length} completed hourly samples were available for ${symbol}.`,
    );
  }
  historicalAssets.push({ id, symbol, prices });
}

const sampleStart = Math.min(
  ...historicalAssets.flatMap((asset) =>
    asset.prices.map((point) => Number(point[0])),
  ),
);
const sampleEnd = Math.max(
  ...historicalAssets.flatMap((asset) =>
    asset.prices.map((point) => Number(point[0])),
  ),
);
const holdoutStart = sampleEnd - 30 * 24 * 60 * 60 * 1000;
const runReport = (plan, strategy, range = {}) =>
  backtestPortfolio(historicalAssets, {
    allocatedCapital: plan.allocatedCapital,
    rules: { ...DEFAULT_BOT_RULES, maxPositions: plan.maxPositions },
    feePctPerSide,
    slippagePctPerSide,
    trendFilter: strategy.trendFilter,
    ...range,
  });
const reports = plans.map((plan) => ({
  ...plan,
  strategies: strategies.map((strategy) => ({
    ...strategy,
    development: runReport(plan, strategy, {
      endAt: holdoutStart - 1,
    }),
    holdout: runReport(plan, strategy, {
      startAt: holdoutStart,
    }),
    fullSample: runReport(plan, strategy),
  })),
}));
console.log(
  JSON.stringify(
    {
      source: "CoinGecko public historical market data",
      timeframe: "1 hour",
      priceResolution: "Hourly sampled prices; 90-day OHLC is unavailable at this resolution.",
      fillModel: "Signals form on a sample and enter at the next consecutive hourly sample; stops and targets are evaluated only at sampled prices.",
      requestedDays: days,
      hourlySamplesByAsset: Object.fromEntries(
        historicalAssets.map((asset) => [asset.symbol, asset.prices.length]),
      ),
      sampleStartedAt: new Date(
        sampleStart,
      ).toISOString(),
      sampleEndedAt: new Date(
        sampleEnd,
      ).toISOString(),
      developmentEndedAt: new Date(holdoutStart - 1).toISOString(),
      holdoutStartedAt: new Date(holdoutStart).toISOString(),
      rules: {
        fastEma: DEFAULT_BOT_RULES.fastEmaPeriod,
        slowEma: DEFAULT_BOT_RULES.slowEmaPeriod,
        stopLossPct: DEFAULT_BOT_RULES.stopLossPct,
        takeProfitPct: DEFAULT_BOT_RULES.takeProfitPct,
        riskPerTradePct: DEFAULT_BOT_RULES.riskPerTradePct,
        dailyLossPausePct: DEFAULT_BOT_RULES.dailyLossPausePct,
        abnormalMovePct: DEFAULT_BOT_RULES.abnormalMovePct,
      },
      assumedCosts: {
        feePctPerSide,
        slippagePctPerSide,
        note: "Illustrative scenario only; no live trade venue or actual cost schedule is configured.",
      },
      reports,
    },
    null,
    2,
  ),
);
