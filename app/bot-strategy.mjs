export const DEFAULT_BOT_RULES = Object.freeze({
  fastEmaPeriod: 9,
  slowEmaPeriod: 21,
  stopLossPct: 2,
  takeProfitPct: 4,
  riskPerTradePct: 1,
  dailyLossPausePct: 3,
  abnormalMovePct: 10,
  maxPositions: 3,
});

export function calculateEma(values, period) {
  if (
    !Number.isInteger(period) ||
    period < 2 ||
    !Array.isArray(values) ||
    values.length < period ||
    values.some((value) => !Number.isFinite(value) || value <= 0)
  ) {
    return [];
  }

  const result = Array(values.length).fill(null);
  let ema =
    values.slice(0, period).reduce((total, value) => total + value, 0) /
    period;
  result[period - 1] = ema;
  const smoothing = 2 / (period + 1);

  for (let index = period; index < values.length; index += 1) {
    ema = values[index] * smoothing + ema * (1 - smoothing);
    result[index] = ema;
  }

  return result;
}

function buildTrendBars(points, { timeframeHours, emaPeriod }) {
  const timeframeMs = timeframeHours * 60 * 60 * 1000;
  const buckets = new Map();
  for (const point of points) {
    const bucket = Math.floor(point[0] / timeframeMs);
    const entries = buckets.get(bucket) || [];
    entries.push(point);
    buckets.set(bucket, entries);
  }

  const validBars = [];
  for (const [bucket, entries] of [...buckets.entries()].sort(
    (left, right) => left[0] - right[0],
  )) {
    if (
      entries.length !== timeframeHours ||
      entries.some(
        (point, index) =>
          index > 0 &&
          (point[0] - entries[index - 1][0] < 50 * 60 * 1000 ||
            point[0] - entries[index - 1][0] > 70 * 60 * 1000),
      )
    ) {
      continue;
    }
    validBars.push({
      bucket,
      time: entries.at(-1)[0],
      price: entries.at(-1)[1],
    });
  }

  const trendByTime = new Map();
  let segment = [];
  const addSegmentTrend = () => {
    if (!segment.length) return;
    const ema = calculateEma(
      segment.map((bar) => bar.price),
      emaPeriod,
    );
    segment.forEach((bar, index) => {
      trendByTime.set(bar.time, {
        ema: ema[index] ?? null,
        previousEma: ema[index - 1] ?? null,
        bucket: bar.bucket,
      });
    });
  };

  for (const bar of validBars) {
    if (
      segment.length &&
      bar.bucket !== segment.at(-1).bucket + 1
    ) {
      addSegmentTrend();
      segment = [];
    }
    segment.push(bar);
  }
  addSegmentTrend();

  const trendBars = validBars.map((bar) => ({
    time: bar.time,
    bucket: bar.bucket,
    ...trendByTime.get(bar.time),
  }));
  const trendBySample = new Map();
  let trendIndex = 0;
  let latestTrend = null;
  for (const [time] of points) {
    while (
      trendIndex < trendBars.length &&
      trendBars[trendIndex].time <= time
    ) {
      latestTrend = trendBars[trendIndex];
      trendIndex += 1;
    }
    trendBySample.set(
      time,
      latestTrend &&
        Math.floor(time / timeframeMs) - latestTrend.bucket <= 1
        ? latestTrend
        : null,
    );
  }
  return trendBySample;
}

export function backtestPortfolio(
  assets,
  {
    allocatedCapital = 180,
    rules = DEFAULT_BOT_RULES,
    feePctPerSide = 0,
    slippagePctPerSide = 0,
    trendFilter = null,
    startAt = null,
    endAt = null,
  } = {},
) {
  if (!Number.isFinite(allocatedCapital) || allocatedCapital <= 0) {
    throw new Error("Allocated capital must be a positive number.");
  }
  if (
    !Number.isFinite(feePctPerSide) ||
    feePctPerSide < 0 ||
    !Number.isFinite(slippagePctPerSide) ||
    slippagePctPerSide < 0
  ) {
    throw new Error("Fee and slippage assumptions must be non-negative.");
  }
  if (
    trendFilter &&
    (!Number.isInteger(trendFilter.timeframeHours) ||
      trendFilter.timeframeHours < 2 ||
      !Number.isInteger(trendFilter.emaPeriod) ||
      trendFilter.emaPeriod < 2)
  ) {
    throw new Error("Trend filter timeframe and EMA period must be valid integers.");
  }
  if (
    (startAt !== null && !Number.isFinite(startAt)) ||
    (endAt !== null && !Number.isFinite(endAt)) ||
    (startAt !== null && endAt !== null && startAt > endAt)
  ) {
    throw new Error("Backtest time range is invalid.");
  }
  if (!Array.isArray(assets) || !assets.length) {
    throw new Error("At least one asset with hourly prices is required.");
  }

  const feeRate = feePctPerSide / 100;
  const slippageRate = slippagePctPerSide / 100;
  const candleMaps = new Map();
  const timestamps = new Set();
  for (const asset of assets) {
    if (!asset?.id || !Array.isArray(asset.prices)) {
      throw new Error("Each asset must include an id and price history.");
    }

    const pointsByTime = new Map(
      asset.prices
        .filter(
          (point) =>
            Array.isArray(point) &&
            Number.isFinite(Number(point[0])) &&
            Number.isFinite(Number(point[1])) &&
            Number(point[1]) > 0,
        )
        .map(([time, price]) => [
          Number(time),
          [Number(time), Number(price)],
        ]),
    );
    const points = [...pointsByTime.values()]
      .sort((left, right) => left[0] - right[0]);
    const fast = calculateEma(
      points.map((point) => point[1]),
      rules.fastEmaPeriod,
    );
    const slow = calculateEma(
      points.map((point) => point[1]),
      rules.slowEmaPeriod,
    );
    const trendByTime = trendFilter
      ? buildTrendBars(points, trendFilter)
      : null;
    const candles = new Map();
    points.forEach(([time, price], index) => {
      const candle = {
        price,
        fast: fast[index],
        slow: slow[index],
        previousFast: fast[index - 1],
        previousSlow: slow[index - 1],
        previousPrice: points[index - 1]?.[1] ?? null,
        previousTime: points[index - 1]?.[0] ?? null,
        trend: trendByTime?.get(time) ?? null,
      };
      candles.set(time, candle);
      timestamps.add(time);
    });
    candleMaps.set(asset.id, { symbol: asset.symbol || asset.id, candles });
  }

  const orderedTimes = [...timestamps]
    .filter(
      (time) =>
        (startAt === null || time >= startAt) &&
        (endAt === null || time <= endAt),
    )
    .sort((a, b) => a - b);
  const openTrades = new Map();
  const pendingEntries = new Map();
  const trades = [];
  const realizedByDay = new Map();
  let realizedPnl = 0;
  let maxDrawdown = 0;
  let peakEquity = allocatedCapital;
  let dailyPauseDays = 0;
  let currentPauseDay = "";

  const estimateUnrealizedPnl = (trade, marketPrice) => {
    const exitFillPrice = marketPrice * (1 - slippageRate);
    const exitNotional = exitFillPrice * trade.quantity;
    return (
      (exitFillPrice - trade.entryPrice) * trade.quantity -
      trade.entryFee -
      exitNotional * feeRate
    );
  };

  const closeTrade = (trade, time, price, reason) => {
    const closeFillPrice = price * (1 - slippageRate);
    const exitNotional = closeFillPrice * trade.quantity;
    const exitFee = exitNotional * feeRate;
    const fees = trade.entryFee + exitFee;
    const slippageCost =
      trade.entrySlippageCost + (price - closeFillPrice) * trade.quantity;
    const pnl =
      (closeFillPrice - trade.entryPrice) * trade.quantity - fees;
    const day = new Date(time).toISOString().slice(0, 10);
    trade.closeTime = time;
    trade.closePrice = price;
    trade.closeFillPrice = closeFillPrice;
    trade.closeReason = reason;
    trade.fees = fees;
    trade.slippageCost = slippageCost;
    trade.realizedPnl = pnl;
    realizedPnl += pnl;
    realizedByDay.set(day, (realizedByDay.get(day) || 0) + pnl);
    openTrades.delete(trade.id);
    trades.push(trade);
  };

  for (const time of orderedTimes) {
    const day = new Date(time).toISOString().slice(0, 10);
    const dailyClosed = realizedByDay.get(day) || 0;
    let openUnrealized = [...openTrades.values()].reduce(
      (total, trade) => {
        const candle = candleMaps.get(trade.id)?.candles.get(time);
        const price = candle?.price ?? trade.lastPrice;
        return total + estimateUnrealizedPnl(trade, price);
      },
      0,
    );
    const atDailyLossLimit =
      dailyClosed + openUnrealized <=
      -(allocatedCapital * (rules.dailyLossPausePct / 100));
    if (atDailyLossLimit && currentPauseDay !== day) {
      dailyPauseDays += 1;
      currentPauseDay = day;
    }

    for (const [assetId, trade] of [...openTrades]) {
      const candle = candleMaps.get(assetId)?.candles.get(time);
      if (!candle) continue;
      trade.lastPrice = candle.price;
      const crossedDown =
        candle.fast !== null &&
        candle.slow !== null &&
        candle.previousFast !== null &&
        candle.previousSlow !== null &&
        candle.previousFast >= candle.previousSlow &&
        candle.fast < candle.slow;

      if (candle.price <= trade.stopPrice) {
        closeTrade(trade, time, candle.price, "stop_loss");
      } else if (candle.price >= trade.targetPrice) {
        closeTrade(trade, time, candle.price, "take_profit");
      } else if (crossedDown) {
        closeTrade(trade, time, candle.price, "ema_cross_down");
      }
    }

    openUnrealized = [...openTrades.values()].reduce(
      (total, trade) => {
        const candle = candleMaps.get(trade.id)?.candles.get(time);
        const price = candle?.price ?? trade.lastPrice;
        return total + estimateUnrealizedPnl(trade, price);
      },
      0,
    );
    const closedToday = realizedByDay.get(day) || 0;
    const pausedToday =
      closedToday + openUnrealized <=
      -(allocatedCapital * (rules.dailyLossPausePct / 100));
    let exposure = [...openTrades.values()].reduce(
      (total, trade) => total + trade.notional,
      0,
    );

    const canOpen = !pausedToday && currentPauseDay !== day;
    const dueEntries = [];
    for (const [assetId, signal] of pendingEntries) {
      const candle = candleMaps.get(assetId)?.candles.get(time);
      if (!candle) {
        if (time - signal.signalTime > 70 * 60 * 1000) {
          pendingEntries.delete(assetId);
        }
        continue;
      }

      pendingEntries.delete(assetId);
      const elapsed = time - signal.signalTime;
      const movePct =
        Math.abs(candle.price - signal.signalPrice) /
        signal.signalPrice *
        100;
      if (
        elapsed < 50 * 60 * 1000 ||
        elapsed > 70 * 60 * 1000 ||
        candle.slow === null ||
        candle.price <= candle.slow ||
        (trendFilter &&
          (!candle.trend ||
            candle.trend.ema === null ||
            candle.trend.previousEma === null ||
            candle.price <= candle.trend.ema ||
            candle.trend.ema <= candle.trend.previousEma)) ||
        movePct > rules.abnormalMovePct
      ) {
        continue;
      }
      dueEntries.push({ assetId, candle, signal });
    }

    if (canOpen) {
      for (const { assetId, candle, signal } of dueEntries) {
        if (
          openTrades.size >= rules.maxPositions ||
          openTrades.has(assetId) ||
          exposure >= allocatedCapital
        ) {
          continue;
        }
        const asset = candleMaps.get(assetId);
        const equityBeforeEntry =
          allocatedCapital +
          realizedPnl +
          [...openTrades.values()].reduce((total, trade) => {
            const openCandle = candleMaps.get(trade.id)?.candles.get(time);
            return (
              total +
              estimateUnrealizedPnl(
                trade,
                openCandle?.price ?? trade.lastPrice,
              )
            );
          }, 0);
        const availableCapital = Math.max(
          Math.min(allocatedCapital, equityBeforeEntry) - exposure,
          0,
        );
        const risk = allocatedCapital * (rules.riskPerTradePct / 100);
        const desiredNotional = risk / (rules.stopLossPct / 100);
        const notional = Math.min(
          desiredNotional,
          availableCapital / (1 + feeRate),
        );
        if (notional < 0.01) continue;

        const entryFillPrice = candle.price * (1 + slippageRate);
        const quantity = notional / entryFillPrice;
        const trade = {
          id: assetId,
          symbol: asset.symbol,
          signalTime: signal.signalTime,
          entryTime: time,
          entryMarketPrice: candle.price,
          entryPrice: entryFillPrice,
          lastPrice: candle.price,
          quantity,
          notional,
          entryFee: notional * feeRate,
          entrySlippageCost: (entryFillPrice - candle.price) * quantity,
          stopPrice: candle.price * (1 - rules.stopLossPct / 100),
          targetPrice: candle.price * (1 + rules.takeProfitPct / 100),
          closeTime: null,
          closePrice: null,
          closeFillPrice: null,
          closeReason: null,
          fees: null,
          slippageCost: null,
          realizedPnl: null,
        };
        openTrades.set(assetId, trade);
        exposure += notional;
      }
    }

    if (canOpen) {
      for (const [assetId, asset] of candleMaps) {
        if (openTrades.has(assetId) || pendingEntries.has(assetId)) continue;
        const candle = asset.candles.get(time);
        if (
          !candle ||
          candle.fast === null ||
          candle.slow === null ||
          candle.previousFast === null ||
          candle.previousSlow === null ||
          candle.previousPrice === null ||
          candle.previousTime === null
        ) {
          continue;
        }
        const crossedUp =
          candle.previousFast <= candle.previousSlow &&
          candle.fast > candle.slow &&
          candle.price > candle.slow;
        const trendIsBullish =
          !trendFilter ||
          (candle.trend?.ema !== null &&
            candle.trend?.ema !== undefined &&
            candle.trend?.previousEma !== null &&
            candle.trend?.previousEma !== undefined &&
            candle.price > candle.trend.ema &&
            candle.trend.ema > candle.trend.previousEma);
        const movePct =
          Math.abs(candle.price - candle.previousPrice) /
          candle.previousPrice *
          100;
        const consecutiveHourlyCandle =
          time - candle.previousTime >= 50 * 60 * 1000 &&
          time - candle.previousTime <= 70 * 60 * 1000;
        if (
          crossedUp &&
          trendIsBullish &&
          movePct <= rules.abnormalMovePct &&
          consecutiveHourlyCandle
        ) {
          pendingEntries.set(assetId, {
            signalTime: time,
            signalPrice: candle.price,
          });
        }
      }
    }

    const openPnl = [...openTrades.values()].reduce(
      (total, trade) =>
        total + estimateUnrealizedPnl(trade, trade.lastPrice),
      0,
    );
    const equity = allocatedCapital + realizedPnl + openPnl;
    peakEquity = Math.max(peakEquity, equity);
    maxDrawdown = Math.max(maxDrawdown, peakEquity - equity);
  }

  for (const trade of [...openTrades.values()]) {
    closeTrade(
      trade,
      orderedTimes.at(-1),
      trade.lastPrice,
      "end_of_backtest",
    );
  }

  const wins = trades.filter((trade) => trade.realizedPnl > 0).length;
  const winners = trades.filter((trade) => trade.realizedPnl > 0);
  const losers = trades.filter((trade) => trade.realizedPnl < 0);
  const grossProfit = winners.reduce(
    (total, trade) => total + trade.realizedPnl,
    0,
  );
  const grossLoss = Math.abs(
    losers.reduce((total, trade) => total + trade.realizedPnl, 0),
  );
  const exitReasons = Object.fromEntries(
    [...new Set(trades.map((trade) => trade.closeReason))].map((reason) => [
      reason,
      trades.filter((trade) => trade.closeReason === reason).length,
    ]),
  );
  const totalFees = trades.reduce((total, trade) => total + trade.fees, 0);
  const totalSlippageCost = trades.reduce(
    (total, trade) => total + trade.slippageCost,
    0,
  );
  return {
    allocatedCapital,
    trendFilter,
    trades,
    tradeCount: trades.length,
    wins,
    losses: trades.length - wins,
    winRatePct: trades.length ? (wins / trades.length) * 100 : 0,
    averageWin: winners.length
      ? grossProfit / winners.length
      : 0,
    averageLoss: losers.length
      ? -grossLoss / losers.length
      : 0,
    profitFactor: grossLoss ? grossProfit / grossLoss : null,
    exitReasons,
    realizedPnl,
    returnPct: (realizedPnl / allocatedCapital) * 100,
    maxDrawdown,
    dailyPauseDays,
    costs: {
      feePctPerSide,
      slippagePctPerSide,
      totalFees,
      totalSlippageCost,
    },
    assumptions: [
      "Signals are confirmed on one hourly sample and enter at the next consecutive sample.",
      "Position sizes are capped to available account equity; borrowing is not modeled.",
      "Only hourly sampled prices are available; intrabar stop/target ordering cannot be simulated.",
      "Fee and slippage rates are illustrative assumptions applied on both entry and exit.",
      "Gaps can worsen stop fills; market impact and spread are not modeled.",
      "Results are historical simulation, not a profitability guarantee.",
    ],
  };
}
