import { createClient } from "@supabase/supabase-js";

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
const FEE_RATE = 0.0025;
const MAX_QUOTE_AGE_MS = 5 * 60_000;

const createAuthenticatedClient = (url, key, authorization) =>
  createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });

const getQuote = async (client, fromAsset, toAsset, amount) => {
  const requestedAssets = [...new Set([fromAsset, toAsset])];
  const externalIds = requestedAssets
    .map((asset) => ASSET_IDS.get(asset))
    .filter(Boolean);
  const prices = {};
  const quoteTimes = [];
  let pryPriceUsd = null;
  let pryPriceUpdatedAt = null;

  if (externalIds.length) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(
        `${COINGECKO_BASE}/simple/price?${new URLSearchParams({
          ids: externalIds.join(","),
          vs_currencies: "usd",
          include_last_updated_at: "true",
        })}`,
        { cache: "no-store", signal: controller.signal },
      );
      if (!response.ok) {
        throw new Error(`Live conversion prices failed (${response.status}).`);
      }
      const data = await response.json();
      for (const asset of requestedAssets) {
        const coinId = ASSET_IDS.get(asset);
        if (!coinId) continue;
        const price = Number(data?.[coinId]?.usd);
        const updatedAt = Number(data?.[coinId]?.last_updated_at) * 1000;
        if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(updatedAt)) {
          throw new Error(`Live ${asset} price is invalid.`);
        }
        prices[asset] = price;
        quoteTimes.push(updatedAt);
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  if (requestedAssets.includes("PRY")) {
    const { data: config, error } = await client
      .from("pry_config")
      .select("current_price, price_mode, paused, updated_at")
      .eq("asset", "PRY")
      .maybeSingle();
    if (error) throw new Error("PRY pricing is unavailable until the PRY migration is applied.");
    if (!config) throw new Error("PRY conversions are currently unavailable.");
    prices.PRY = Number(config.current_price);
    pryPriceUsd = String(config.current_price);
    pryPriceUpdatedAt = config.updated_at;
    quoteTimes.push(
      config.paused || config.price_mode === "Still"
        ? Date.now()
        : new Date(config.updated_at).getTime(),
    );
  }

  const priceUpdatedAt = quoteTimes.length
    ? new Date(Math.min(...quoteTimes))
    : new Date();
  if (
    Date.now() - priceUpdatedAt.getTime() > MAX_QUOTE_AGE_MS ||
    priceUpdatedAt.getTime() > Date.now()
  ) {
    throw new Error("The conversion quote is stale. Refresh before continuing.");
  }

  const rate = prices[fromAsset] / prices[toAsset];
  const grossAmount = amount * rate;
  const feeAmount = grossAmount * FEE_RATE;
  return {
    fromAsset,
    toAsset,
    pryPriceUsd,
    pryPriceUpdatedAt,
    fromPriceUsd: prices[fromAsset],
    toPriceUsd: prices[toAsset],
    rate,
    amount,
    grossAmount,
    feeRate: FEE_RATE,
    feeAmount,
    netAmount: grossAmount - feeAmount,
    updatedAt: priceUpdatedAt.toISOString(),
    expiresAt: new Date(priceUpdatedAt.getTime() + MAX_QUOTE_AGE_MS).toISOString(),
    stale: false,
  };
};

const authenticate = async (request) => {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return { error: Response.json({ error: "Authentication required." }, { status: 401 }) };
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return { error: Response.json({ error: "Supabase is not configured." }, { status: 503 }) };
  }
  const client = createAuthenticatedClient(url, anonKey, authorization);
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user) {
    return { error: Response.json({ error: "Authentication required." }, { status: 401 }) };
  }
  return { url, authorization, client, user: data.user };
};

const validatePair = (fromAsset, toAsset, amount) => {
  const supported = new Set([...ASSET_IDS.keys(), "PRY"]);
  if (
    !supported.has(fromAsset) ||
    !supported.has(toAsset) ||
    fromAsset === toAsset ||
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
    return "Choose two different supported assets and enter a positive amount.";
  }
  return null;
};

export async function GET(request) {
  const auth = await authenticate(request);
  if (auth.error) return auth.error;

  const params = new URL(request.url).searchParams;
  const fromAsset = (params.get("from") || "").toUpperCase();
  const toAsset = (params.get("to") || "").toUpperCase();
  const amount = Number(params.get("amount"));
  const validationError = validatePair(fromAsset, toAsset, amount);
  if (validationError) return Response.json({ error: validationError }, { status: 400 });

  try {
    const quote = await getQuote(auth.client, fromAsset, toAsset, amount);
    return Response.json(quote, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json(
      { error: error?.message || "A live conversion quote is unavailable.", stale: true },
      { status: 502 },
    );
  }
}

export async function POST(request) {
  const auth = await authenticate(request);
  if (auth.error) return auth.error;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    return Response.json({ error: "Server accounting credentials are not configured." }, { status: 503 });
  }

  try {
    const body = await request.json();
    const fromAsset = String(body?.fromAsset || "").toUpperCase();
    const toAsset = String(body?.toAsset || "").toUpperCase();
    const amount = Number(body?.amount);
    const requestId = String(body?.requestId || "");
    const validationError = validatePair(fromAsset, toAsset, amount);
    if (validationError) return Response.json({ error: validationError }, { status: 400 });
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return Response.json({ error: "A valid conversion request ID is required." }, { status: 400 });
    }

    const serviceClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL,
      serviceRoleKey,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data: priorResult, error: priorError } = await serviceClient.rpc(
      "get_internal_conversion_result",
      {
        p_user_id: auth.user.id,
        p_from_asset: fromAsset,
        p_to_asset: toAsset,
        p_amount: amount,
        p_request_id: requestId,
      },
    );
    if (priorError) {
      return Response.json(
        { error: priorError.message || "The prior conversion could not be resolved." },
        { status: 409 },
      );
    }
    if (priorResult?.found === true) {
      return Response.json(priorResult.response, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    const quote = await getQuote(auth.client, fromAsset, toAsset, amount);
    const confirmedQuote = body?.confirmedQuote;
    if (
      confirmedQuote?.fromAsset !== fromAsset ||
      confirmedQuote?.toAsset !== toAsset ||
      Number(confirmedQuote?.amount) !== amount ||
      Number(confirmedQuote?.fromPriceUsd) !== quote.fromPriceUsd ||
      Number(confirmedQuote?.toPriceUsd) !== quote.toPriceUsd ||
      Number(confirmedQuote?.netAmount) !== quote.netAmount ||
      confirmedQuote?.pryPriceUsd !== quote.pryPriceUsd ||
      confirmedQuote?.pryPriceUpdatedAt !== quote.pryPriceUpdatedAt ||
      !Number.isFinite(Date.parse(confirmedQuote?.expiresAt)) ||
      Date.parse(confirmedQuote.expiresAt) <= Date.now()
    ) {
      return Response.json(
        { error: "The live quote changed or expired. Refresh and review the conversion again." },
        { status: 409 },
      );
    }

    const { data, error } = await serviceClient.rpc("convert_internal_assets", {
      p_user_id: auth.user.id,
      p_from_asset: fromAsset,
      p_to_asset: toAsset,
      p_amount: amount,
      p_from_usd_price: quote.fromPriceUsd,
      p_to_usd_price: quote.toPriceUsd,
      p_pry_price: quote.pryPriceUsd,
      p_pry_price_updated_at: quote.pryPriceUpdatedAt,
      p_quote_updated_at: quote.updatedAt,
      p_request_id: requestId,
    });
    if (error) {
      return Response.json({ error: error.message || "Conversion could not be completed." }, { status: 409 });
    }
    return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Internal conversion failed:", error);
    return Response.json(
      { error: error?.message || "Conversion could not be completed." },
      { status: 502 },
    );
  }
}
