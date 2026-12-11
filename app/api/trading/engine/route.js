import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const ENGINE_ASSETS = [
  "bitcoin",
  "ethereum",
  "litecoin",
  "solana",
  "binancecoin",
];

const MARKET_API_BASE = "https://api.coingecko.com/api/v3";
const HOUR_MS = 60 * 60 * 1000;
const MAX_QUOTE_AGE_MS = 15 * 60 * 1000;

export async function POST(request) {
  const suppliedSecret = request.headers.get("x-engine-secret");
  const engineSecret = process.env.COINMASTER_ENGINE_SECRET;
  const suppliedBuffer = Buffer.from(suppliedSecret || "");
  const expectedBuffer = Buffer.from(engineSecret || "");
  if (
    expectedBuffer.length === 0 ||
    suppliedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    return Response.json(
      { error: "Engine authentication is not configured." },
      { status: 401 },
    );
  }

  const supabaseUrl = process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return Response.json(
      { error: "Server Supabase credentials are not configured." },
      { status: 503 },
    );
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const [quotesResponse, ...marketResponses] = await Promise.all([
      fetch(
        `${MARKET_API_BASE}/simple/price?${new URLSearchParams({
          ids: ENGINE_ASSETS.join(","),
          vs_currencies: "usd",
          include_last_updated_at: "true",
        })}`,
        { cache: "no-store", signal: controller.signal },
      ),
      ...ENGINE_ASSETS.map((coinId) =>
        fetch(
          `${MARKET_API_BASE}/coins/${coinId}/market_chart?vs_currency=usd&days=7&interval=hourly`,
          { cache: "no-store", signal: controller.signal },
        ).catch(() => null),
      ),
    ]).finally(() => clearTimeout(timeout));

    if (!quotesResponse.ok) {
      throw new Error(
        `Current market price request failed (${quotesResponse.status}).`,
      );
    }
    const quotes = await quotesResponse.json();
    const now = Date.now();
    const coins = await Promise.all(
      ENGINE_ASSETS.map(async (coinId) => {
        const response = marketResponses[ENGINE_ASSETS.indexOf(coinId)];
        let prices = [];
        if (response?.ok) {
          const data = await response.json();
          if (Array.isArray(data?.prices)) {
            prices = data.prices.filter(
              (point) =>
                Array.isArray(point) &&
                point.length >= 2 &&
                Number.isFinite(Number(point[0])) &&
                Number.isFinite(Number(point[1])) &&
                Number(point[1]) > 0 &&
                Number(point[0]) <= now - HOUR_MS,
            );
            prices = prices.filter((point, index) => {
              if (!index) return true;
              const previous = prices[index - 1];
              return Number(point[0]) > Number(previous[0]);
            });
            const lastCandleAt = Number(prices.at(-1)?.[0]);
            const hasIncompleteHourlySeries = prices.some(
              (point, index) => {
                if (index === 0) return false;
                const gap = Number(point[0]) - Number(prices[index - 1][0]);
                return gap < 50 * 60 * 1000 || gap > 70 * 60 * 1000;
              },
            );
            if (
              prices.length < 23 ||
              hasIncompleteHourlySeries ||
              !Number.isFinite(lastCandleAt) ||
              now - lastCandleAt > 2 * HOUR_MS
            ) {
              prices = [];
            }
          }
        }
        const currentPrice = Number(quotes?.[coinId]?.usd);
        const quoteUpdatedAt =
          Number(quotes?.[coinId]?.last_updated_at) * 1000;
        if (
          !Number.isFinite(currentPrice) ||
          currentPrice <= 0 ||
          !Number.isFinite(quoteUpdatedAt) ||
          quoteUpdatedAt > now ||
          now - quoteUpdatedAt > MAX_QUOTE_AGE_MS
        ) {
          return null;
        }
        return {
          coin_id: coinId,
          symbol: coinId === "binancecoin"
            ? "bnb"
            : coinId === "bitcoin"
              ? "btc"
              : coinId === "ethereum"
                ? "eth"
                : coinId === "litecoin"
                  ? "ltc"
                  : "sol",
          current_price: currentPrice,
          prices,
        };
      }),
    );
    const availableCoins = coins.filter(Boolean);
    if (!availableCoins.length) {
      throw new Error("No usable current market prices were returned.");
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      global: {
        headers: {
          Authorization: `Bearer ${serviceRoleKey}`,
        },
      },
    });
    const actionId = globalThis.crypto.randomUUID();
    const { data, error } = await supabase.rpc("engine_tick", {
      p_market_snapshot: { coins: availableCoins },
      p_action_id: actionId,
    });
    if (error) throw error;

    return Response.json({
      success: true,
      action_id: actionId,
      result: data,
      coins_processed: availableCoins.length,
      coins_skipped: ENGINE_ASSETS.length - availableCoins.length,
      coins_with_hourly_history: availableCoins.filter(
        (coin) => coin.prices.length >= 23,
      ).length,
    });
  } catch (error) {
    console.error("Automated trading engine tick failed:", error);
    return Response.json(
      { error: error?.message || "Automated trading engine tick failed." },
      { status: 502 },
    );
  }
}
