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
const MAX_PRICE_AGE_MS = 5 * 60_000;

const createAuthenticatedClient = (url, key, authorization) =>
  createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  });

const getUser = async (request) => {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return { error: Response.json({ error: "Authentication required." }, { status: 401 }) };
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey || !serviceRoleKey) {
    return {
      error: Response.json(
        { error: "Portfolio accounting is not configured on the server." },
        { status: 503 },
      ),
    };
  }

  const client = createAuthenticatedClient(url, anonKey, authorization);
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user) {
    return { error: Response.json({ error: "Authentication required." }, { status: 401 }) };
  }
  return {
    client,
    serviceClient: createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
    user: data.user,
  };
};

const fetchUsdPrices = async (assets) => {
  const externalAssets = assets.filter((asset) => ASSET_IDS.has(asset));
  const prices = {};
  const timestamps = [];

  if (externalAssets.length) {
    const ids = externalAssets.map((asset) => ASSET_IDS.get(asset));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(
        `${COINGECKO_BASE}/simple/price?${new URLSearchParams({
          ids: ids.join(","),
          vs_currencies: "usd",
          include_last_updated_at: "true",
        })}`,
        { cache: "no-store", signal: controller.signal },
      );
      if (!response.ok) {
        throw new Error(`Portfolio prices failed (${response.status}).`);
      }
      const data = await response.json();
      for (const asset of externalAssets) {
        const quote = data?.[ASSET_IDS.get(asset)];
        const price = Number(quote?.usd);
        const updatedAt = Number(quote?.last_updated_at) * 1000;
        if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(updatedAt)) {
          throw new Error(`A valid ${asset} USD price is unavailable.`);
        }
        prices[asset] = price;
        timestamps.push(updatedAt);
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  return { prices, timestamps };
};

export async function GET(request) {
  const auth = await getUser(request);
  if (auth.error) return auth.error;

  try {
    const { data: balances, error: balancesError } = await auth.client
      .from("wallet_balances")
      .select("asset, balance")
      .eq("user_id", auth.user.id);
    if (balancesError) throw balancesError;

    const assets = [...new Set((balances || []).map((balance) => balance.asset))];
    const { prices, timestamps } = await fetchUsdPrices(assets);
    if (assets.includes("PRY")) {
      const { data: config, error } = await auth.client
        .from("pry_config")
        .select("current_price")
        .eq("asset", "PRY")
        .maybeSingle();
      if (error) throw new Error("PRY pricing is unavailable.");
      if (!config) throw new Error("PRY is not configured.");
      const price = Number(config.current_price);
      if (!Number.isFinite(price) || price <= 0) {
        throw new Error("A valid PRY USD price is unavailable.");
      }
      prices.PRY = price;
    }

    const providerUpdatedAt = timestamps.length
      ? new Date(Math.min(...timestamps))
      : new Date();
    const providerTime = providerUpdatedAt.getTime();
    const stale =
      providerTime > Date.now() ||
      Date.now() - providerTime > MAX_PRICE_AGE_MS;
    const { data, error } = await auth.serviceClient.rpc(
      "get_portfolio_accounting",
      {
        p_user_id: auth.user.id,
        p_prices: prices,
        p_capture_snapshot: !stale,
      },
    );
    if (error) throw error;

    return Response.json({
      data,
      updatedAt: new Date().toISOString(),
      providerUpdatedAt: providerUpdatedAt.toISOString(),
      stale,
    }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Portfolio accounting request failed:", error);
    return Response.json({
      error: error?.message || "Portfolio accounting could not be loaded.",
      stale: true,
    }, { status: 502 });
  }
}
