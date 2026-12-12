import { timingSafeEqual } from "node:crypto";
import { sendNotification, setVapidDetails } from "web-push";
import { createClient } from "@supabase/supabase-js";
import { DISPLAY_CURRENCIES } from "../../../locale-data.mjs";

const COINGECKO_BASE = "https://api.coingecko.com/api/v3";
const ASSET_IDS = new Map([
  ["BTC", "bitcoin"],
  ["ETH", "ethereum"],
  ["USDT", "tether"],
  ["USDC", "usd-coin"],
  ["LTC", "litecoin"],
  ["BNB", "binancecoin"],
  ["SOL", "solana"],
]);
const SUPPORTED_ASSETS = [...ASSET_IDS.keys(), "PRY"];
const MAX_PRICE_AGE_MS = 5 * 60_000;
const SUPPORTED_CURRENCIES = new Set(
  DISPLAY_CURRENCIES.map((currency) => currency.toLowerCase()),
);

const secretsMatch = (provided, expected) => {
  if (!provided || !expected) return false;
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  return providedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(providedBuffer, expectedBuffer);
};

const fetchJson = async (url) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`Market alert price request failed (${response.status}).`);
    }
    return response.json();
  } finally {
    clearTimeout(timeout);
  }
};

const readAllPreferences = async (client) => {
  const preferences = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await client
      .from("user_watchlist_preferences")
      .select("user_id, price_alerts")
      .range(offset, offset + 999);
    if (error) throw error;
    preferences.push(...(data || []));
    if (!data || data.length < 1000) return preferences;
  }
};

const collectRequestedQuotes = (preferences, providerCurrencies) => {
  const currencies = new Set(["usd"]);
  const alerts = [];
  for (const preference of preferences) {
    if (!Array.isArray(preference.price_alerts)) continue;
    for (const alert of preference.price_alerts) {
      const symbol = String(alert?.symbol || "").toUpperCase();
      const currency = String(alert?.currency || "").toLowerCase();
      if (
        alert?.triggeredAt ||
        !SUPPORTED_ASSETS.includes(symbol) ||
        !SUPPORTED_CURRENCIES.has(currency) ||
        !providerCurrencies.has(currency) ||
        (symbol === "PRY" && currency !== "usd")
      ) continue;
      currencies.add(currency);
      alerts.push({ symbol, currency });
    }
  }
  return [[...currencies], alerts];
};

const fetchFreshPriceMap = async (currencies, alerts, serviceClient) => {
  const prices = {};
  const ids = [...ASSET_IDS.values()];
  const currencyList = [...currencies];
  for (const currency of currencyList) prices[currency] = {};

  for (let offset = 0; offset < currencyList.length; offset += 10) {
    const batch = currencyList.slice(offset, offset + 10);
    const result = await fetchJson(
      `${COINGECKO_BASE}/simple/price?${new URLSearchParams({
        ids: ids.join(","),
        vs_currencies: batch.join(","),
        include_last_updated_at: "true",
      })}`,
    );
    for (const [symbol, coinId] of ASSET_IDS) {
      const quote = result?.[coinId];
      const updatedAt = Number(quote?.last_updated_at) * 1000;
      if (
        !Number.isFinite(updatedAt) ||
        Date.now() - updatedAt > MAX_PRICE_AGE_MS ||
        updatedAt > Date.now()
      ) continue;
      for (const currency of batch) {
        const price = Number(quote?.[currency]);
        if (Number.isFinite(price) && price > 0) {
          prices[currency.toUpperCase()][symbol] = price;
        }
      }
    }
  }

  if (alerts.some((alert) => alert.symbol === "PRY")) {
    const { data: config, error } = await serviceClient
      .from("pry_config")
      .select("current_price, price_mode, paused, updated_at")
      .eq("asset", "PRY")
      .maybeSingle();
    if (error) throw new Error("PRY alert pricing is unavailable.");
    if (!config) throw new Error("PRY is not configured.");
    const price = Number(config.current_price);
    const updatedAt = Date.parse(config.updated_at);
    const stable = config.paused || config.price_mode === "Still";
    if (
      Number.isFinite(price) &&
      price > 0 &&
      (stable ||
        (Number.isFinite(updatedAt) &&
          Date.now() - updatedAt <= MAX_PRICE_AGE_MS &&
          updatedAt <= Date.now()))
    ) {
      prices.USD.PRY = price;
    }
  }

  return prices;
};

const sendPendingDeliveries = async (client) => {
  const { data: deliveries, error: claimError } = await client.rpc(
    "claim_market_alert_deliveries",
  );
  if (claimError) throw claimError;
  if (!deliveries?.length) return { delivered: 0, failed: 0 };

  const userIds = [...new Set(deliveries.map((delivery) => delivery.user_id))];
  const { data: subscriptions, error: subscriptionError } = await client
    .from("market_alert_push_subscriptions")
    .select("user_id, endpoint, p256dh, auth")
    .in("user_id", userIds);
  if (subscriptionError) throw subscriptionError;

  let delivered = 0;
  let failed = 0;
  for (const delivery of deliveries) {
    const userSubscriptions = (subscriptions || []).filter(
      (subscription) => subscription.user_id === delivery.user_id,
    );
    let deliverySucceeded = false;
    const errors = [];
    for (const subscription of userSubscriptions) {
      try {
        await sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: {
              p256dh: subscription.p256dh,
              auth: subscription.auth,
            },
          },
          JSON.stringify({
            title: delivery.title,
            body: delivery.body,
            url: "/",
          }),
          { TTL: 60 * 60 },
        );
        deliverySucceeded = true;
      } catch (error) {
        errors.push(error?.message || "Push delivery failed.");
        if (error?.statusCode === 404 || error?.statusCode === 410) {
          const { error: deleteError } = await client
            .from("market_alert_push_subscriptions")
            .delete()
            .eq("endpoint", subscription.endpoint);
          if (deleteError) {
            console.error("Expired push subscription removal failed:", deleteError);
          }
        }
      }
    }

    const { error: finishError } = await client.rpc(
      "finish_market_alert_delivery",
      {
        p_delivery_id: delivery.id,
        p_succeeded: deliverySucceeded,
        p_error: deliverySucceeded
          ? null
          : errors.join("; ") || "No active push subscription is registered.",
      },
    );
    if (finishError) throw finishError;
    if (deliverySucceeded) delivered += 1;
    else failed += 1;
  }
  return { delivered, failed };
};

export async function POST(request) {
  if (!secretsMatch(
    request.headers.get("x-market-alert-dispatch-secret"),
    process.env.COINMASTER_ALERT_DISPATCH_SECRET,
  )) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    return Response.json(
      { error: "Background alert server credentials are not configured." },
      { status: 503 },
    );
  }

  const client = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const preferences = await readAllPreferences(client);
    const providerCurrenciesResponse = await fetchJson(
      `${COINGECKO_BASE}/simple/supported_vs_currencies`,
    );
    if (!Array.isArray(providerCurrenciesResponse)) {
      throw new Error("Supported market currencies could not be loaded.");
    }
    const providerCurrencies = new Set(
      providerCurrenciesResponse.map((currency) => String(currency).toLowerCase()),
    );
    const [currencies, alerts] = collectRequestedQuotes(
      preferences,
      providerCurrencies,
    );
    const prices = await fetchFreshPriceMap(currencies, alerts, client);

    const { data: triggeredCount, error: evaluateError } = await client.rpc(
      "evaluate_market_price_alerts",
      { p_prices: prices },
    );
    if (evaluateError) throw evaluateError;

    const usdPrices = prices.USD || {};
    let snapshotUserCount = 0;
    if (Object.keys(usdPrices).length > 0) {
      const { data, error } = await client.rpc(
        "capture_portfolio_snapshots",
        { p_prices: usdPrices },
      );
      if (error) throw error;
      snapshotUserCount = Number(data) || 0;
    }

    let deliveryResults = { delivered: 0, failed: 0 };
    const { data: pendingDeliveries, error: pendingError } = await client
      .from("market_alert_delivery_outbox")
      .select("id")
      .in("status", ["pending", "sending"])
      .limit(1);
    if (pendingError) throw pendingError;
    if (pendingDeliveries?.length) {
      const publicKey = process.env.NEXT_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY;
      const privateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
      const subject = process.env.WEB_PUSH_SUBJECT;
      if (!publicKey || !privateKey || !subject) {
        return Response.json(
          {
            error: "VAPID keys and WEB_PUSH_SUBJECT are required for background push delivery.",
            triggeredCount,
            snapshotUserCount,
          },
          { status: 503 },
        );
      }
      setVapidDetails(subject, publicKey, privateKey);
      deliveryResults = await sendPendingDeliveries(client);
    }

    return Response.json({
      success: true,
      triggeredCount: Number(triggeredCount) || 0,
      snapshotUserCount,
      ...deliveryResults,
    }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Background market alert dispatch failed:", error);
    return Response.json(
      {
        error: error?.message || "Background market alert dispatch failed.",
      },
      { status: 502 },
    );
  }
}
