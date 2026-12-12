import { DISPLAY_CURRENCIES } from "../../locale-data.mjs";
import { createMarketDataCache } from "../../market-data-cache.mjs";

const COINGECKO_BASE = "https://api.coingecko.com/api/v3";
const cache = createMarketDataCache();
const VALID_CURRENCIES = new Set(
  DISPLAY_CURRENCIES.map((currency) => currency.toLowerCase()),
);

const fetchJson = async (path) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`${COINGECKO_BASE}${path}`, {
      cache: "no-store",
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`CoinGecko request failed (${response.status}).`);
    }
    return response.json();
  } finally {
    clearTimeout(timeout);
  }
};

const getQuery = (url) => {
  const type = url.searchParams.get("type") || "prices";
  const currency = (url.searchParams.get("currency") || "usd").toLowerCase();
  if (!VALID_CURRENCIES.has(currency)) {
    throw new Error("Unsupported market display currency.");
  }

  if (type === "currencies") {
    return { key: "currencies", path: "/simple/supported_vs_currencies" };
  }
  if (type === "global") {
    return { key: "global", path: "/global" };
  }
  if (type === "markets") {
    return {
      key: `markets:${currency}`,
      path: `/coins/markets?${new URLSearchParams({
        vs_currency: currency,
        order: "market_cap_desc",
        per_page: "100",
        page: "1",
        sparkline: "true",
        price_change_percentage: "24h,7d",
      })}`,
    };
  }
  if (type === "chart") {
    const coin = url.searchParams.get("coin") || "";
    const days = url.searchParams.get("days") || "7";
    if (!/^[a-z0-9-]{1,100}$/i.test(coin)) {
      throw new Error("Invalid cryptocurrency identifier.");
    }
    if (!["1", "7", "30", "90", "365"].includes(days)) {
      throw new Error("Unsupported chart timeframe.");
    }
    return {
      key: `chart:${coin}:${currency}:${days}`,
      path: `/coins/${encodeURIComponent(coin)}/market_chart?${new URLSearchParams({
        vs_currency: currency,
        days,
      })}`,
    };
  }
  if (type !== "prices") {
    throw new Error("Unsupported market data request.");
  }

  const ids = (url.searchParams.get("ids") || "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => /^[a-z0-9-]{1,100}$/i.test(id))
    .slice(0, 100);
  const currencies = (url.searchParams.get("vs_currencies") || currency)
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => VALID_CURRENCIES.has(item));
  if (!ids.length || !currencies.length) {
    throw new Error("Market price query requires supported asset IDs and currencies.");
  }
  const query = new URLSearchParams({
    ids: ids.join(","),
    vs_currencies: currencies.join(","),
    include_24hr_change: "true",
    include_last_updated_at: "true",
  });
  return {
    key: `prices:${ids.join(",")}:${currencies.join(",")}`,
    path: `/simple/price?${query}`,
  };
};

const getProviderUpdatedAt = (type, data) => {
  const timestamps = type === "prices"
    ? Object.values(data || {}).map((quote) => Number(quote?.last_updated_at) * 1000)
    : type === "markets" && Array.isArray(data)
      ? data.map((coin) => new Date(coin?.last_updated || 0).getTime())
      : type === "chart" && Array.isArray(data?.prices)
        ? [Number(data.prices.at(-1)?.[0])]
        : [];
  const validTimestamps = timestamps.filter(
    (timestamp) => Number.isFinite(timestamp) && timestamp > 0,
  );
  return validTimestamps.length ? Math.min(...validTimestamps) : null;
};

export async function GET(request) {
  const url = new URL(request.url);
  try {
    const { key, path } = getQuery(url);
    const result = await cache.get(key, () => fetchJson(path));
    const providerUpdatedAt = getProviderUpdatedAt(
      url.searchParams.get("type") || "prices",
      result.data,
    );
    const providerStale =
      providerUpdatedAt !== null &&
      Date.now() - providerUpdatedAt > 5 * 60_000;
    const stale = result.stale || providerStale;

    return Response.json({
      data: result.data,
      updatedAt: new Date(result.updatedAt).toISOString(),
      providerUpdatedAt: providerUpdatedAt
        ? new Date(providerUpdatedAt).toISOString()
        : null,
      stale,
      error: result.error || null,
      source: "CoinGecko",
    }, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Market data proxy error:", error);
    return Response.json({
      data: null,
      updatedAt: null,
      providerUpdatedAt: null,
      stale: true,
      error: error?.message || "Market data is temporarily unavailable.",
    }, { status: 502 });
  }
}
