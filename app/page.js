"use client";

import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useSyncExternalStore,
} from "react";
import { createClient } from "@supabase/supabase-js";
import {
  LayoutDashboard,
  Wallet,
  BarChart3,
  LineChart,
  TrendingUp,
  Star,
  History,
  PieChart,
  HelpCircle,
  Settings,
  LogOut,
  Menu,
  X,
  ChevronLeft,
  ChevronRight,
  Bell,
  ShieldAlert,
  Globe,
  Languages,
  CheckCircle2,
  ChevronDown,
  ArrowRight,
  Copy,
  Check,
  Search,
} from "lucide-react";
import LandingPage, {
  COUNTRY_OPTIONS,
  LANDING_LANGUAGES,
} from "./landing-page";
import {
  DISPLAY_CURRENCIES,
  DISPLAY_CURRENCY_OPTIONS,
  getCountryDefaultCurrency,
  getCountryDefaultLanguage,
  getCountryName,
  normalizeCountryCode,
} from "./locale-data.mjs";
import { translateAppText } from "./app-translations";
import useAccessibleDialog from "./use-accessible-dialog";
import {
  PLAN_PRICES,
  PLAN_TRADING_CAPITAL,
  calculateRelativeStrengthIndex,
  calculateSimpleMovingAverage,
  createPlanSelectionStore,
  buildSignupMetadata,
  buildTransactionCursorFilter,
  copyAddressToClipboard,
  filterTransactionsByType,
  formatAssetAmount as formatAssetAmountValue,
  formatCurrency as formatCurrencyValue,
  formatDate as formatDateValue,
  formatDateTime as formatDateTimeValue,
  formatFinancialAmount as formatFinancialAmountValue,
  formatNumber,
  formatSupabaseError,
  getAuthenticationErrorMessage,
  getConversionEstimate,
  getDepositFeeDetails,
  getWithdrawalFeeDetails,
  getPasswordRecoveryFailureKind,
  clearPasswordRecoveryCallbackFromUrl,
  createPasswordRecoveryState,
  parsePasswordRecoveryState,
  getTransactionPageResult,
  getTransactionStatusPresentation,
  convertAmountDenomination,
  getDepositAssetPrecision,
  getDeviceActivityLabel,
  getConfiguredDepositWallets,
  getDisplayDepositFeeDetails,
  normalizeDisplayAmountInput,
  resolveAppLocale,
  SUPPORTED_ASSET_NETWORKS,
} from "./product-utils.mjs";

// Initialize Supabase Client
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const supabase =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          flowType: "pkce",
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null;

const decodeBase64Url = (value) => {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = `${value.replaceAll("-", "+").replaceAll("_", "/")}${padding}`;
  const raw = globalThis.atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
};

const DISPLAY_CURRENCY_STORAGE_KEY = "coinmaster.display-currency";
const WATCHLIST_STORAGE_KEY = "coinmaster.watchlist-alerts";
const ACTIVE_TAB_STORAGE_KEY = "coinmaster.active-tab";
const LANDING_PREFERENCES_STORAGE_KEY = "coinmaster.landing-preferences";
const SELECTED_PLAN_STORAGE_KEY = "coinmaster.selected-plan";
const PASSWORD_RECOVERY_STATE_STORAGE_KEY = "coinmaster.password-recovery";
const DEVICE_ACTIVITY_STORAGE_KEY = "coinmaster.device-activity-id";
const TRANSACTION_PAGE_SIZE = 20;
const KNOWN_TRANSACTION_TYPES = [
  "admin_credit",
  "admin_transfer_received",
  "admin_transfer_sent",
  "transfer_received",
  "transfer_sent",
];
const SUPPORT_CATEGORIES = [
  "account",
  "wallet",
  "transaction",
  "security",
  "other",
];
const WITHDRAWAL_NETWORKS = SUPPORTED_ASSET_NETWORKS;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const getPersistentDeviceActivityId = () => {
  const savedId = globalThis.localStorage.getItem(DEVICE_ACTIVITY_STORAGE_KEY);
  if (savedId && UUID_PATTERN.test(savedId)) return savedId;
  const deviceId = globalThis.crypto.randomUUID();
  globalThis.localStorage.setItem(DEVICE_ACTIVITY_STORAGE_KEY, deviceId);
  return deviceId;
};

const detectDeviceActivityLabel = async () => {
  const deviceHints = globalThis.navigator?.userAgentData;
  let model = "";
  if (typeof deviceHints?.getHighEntropyValues === "function") {
    try {
      ({ model = "" } = await deviceHints.getHighEntropyValues(["model"]));
    } catch (error) {
      console.warn("Device model hint unavailable:", error);
    }
  }
  return getDeviceActivityLabel({
    model,
    mobile: deviceHints?.mobile,
    platform: globalThis.navigator?.platform,
  });
};

const getDateInputToday = () => {
  const date = new Date();
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
};
const DEFAULT_LANDING_PREFERENCES = JSON.stringify({
  country: "",
  language: "English",
  currency: "USD",
});
let landingPreferencesSnapshot = DEFAULT_LANDING_PREFERENCES;
let landingPreferencesInitialized = false;
const landingPreferencesListeners = new Set();
const selectedPlanStore = createPlanSelectionStore(
  {
    getItem: (key) => globalThis.localStorage.getItem(key),
    setItem: (key, value) => globalThis.localStorage.setItem(key, value),
  },
  SELECTED_PLAN_STORAGE_KEY,
);

const getLandingPreferencesSnapshot = () => {
  if (!landingPreferencesInitialized) {
    try {
      const savedPreferences = globalThis.localStorage.getItem(
        LANDING_PREFERENCES_STORAGE_KEY,
      );
      if (savedPreferences) {
        const preferences = JSON.parse(savedPreferences);
        const country = normalizeCountryCode(
          preferences.country_code || preferences.country,
        );
        const savedCurrency =
          preferences.currency_code ||
          preferences.currency ||
          globalThis.localStorage.getItem(DISPLAY_CURRENCY_STORAGE_KEY);
        landingPreferencesSnapshot = JSON.stringify({
          country,
          language: LANDING_LANGUAGES.some(
            (language) => language.value === preferences.language,
          )
            ? preferences.language
            : country
              ? getCountryDefaultLanguage(country)
              : "English",
          currency: DISPLAY_CURRENCIES.includes(savedCurrency)
            ? savedCurrency
            : country
              ? getCountryDefaultCurrency(country)
              : "USD",
        });
      }
    } catch (err) {
      console.error("Landing preferences read error:", err);
      landingPreferencesSnapshot = DEFAULT_LANDING_PREFERENCES;
    }
    landingPreferencesInitialized = true;
  }
  return landingPreferencesSnapshot;
};

const subscribeToLandingPreferences = (listener) => {
  landingPreferencesListeners.add(listener);
  const handleStorage = (event) => {
    if (event.key !== LANDING_PREFERENCES_STORAGE_KEY) return;
    landingPreferencesInitialized = false;
    getLandingPreferencesSnapshot();
    landingPreferencesListeners.forEach((notify) => notify());
  };
  globalThis.addEventListener("storage", handleStorage);
  return () => {
    landingPreferencesListeners.delete(listener);
    globalThis.removeEventListener("storage", handleStorage);
  };
};

const saveLandingPreferences = (country, language, currency) => {
  landingPreferencesSnapshot = JSON.stringify({ country, language, currency });
  landingPreferencesInitialized = true;
  landingPreferencesListeners.forEach((listener) => listener());
  globalThis.localStorage.setItem(
    LANDING_PREFERENCES_STORAGE_KEY,
    landingPreferencesSnapshot,
  );
  globalThis.localStorage.setItem(DISPLAY_CURRENCY_STORAGE_KEY, currency);
};
const APP_SECTION_IDS = [
  "dashboard",
  "wallet",
  "markets",
  "trade-estimator",
  "converter",
  "bot-trading",
  "market-alerts",
  "watchlist",
  "transactions",
  "portfolio",
  "settings",
  "support",
  "backend",
];
const LEGACY_APP_SECTION_IDS = {
  trade: "trade-estimator",
  bot: "bot-trading",
  "transaction-history": "transactions",
};
const PRICE_REFRESH_INTERVAL_MS = 60_000;
const MARKET_CHART_TIMEFRAMES = Object.freeze([
  { value: "1H", lookbackMs: 60 * 60_000, days: "1" },
  { value: "4H", lookbackMs: 4 * 60 * 60_000, days: "1" },
  { value: "1D", lookbackMs: 24 * 60 * 60_000, days: "1" },
  { value: "1W", lookbackMs: 7 * 24 * 60 * 60_000, days: "7" },
  { value: "1M", lookbackMs: 30 * 24 * 60 * 60_000, days: "30" },
]);
const MARKET_DATA_API_URL = "/api/markets";
const BOT_CONFIG_DEFAULTS = Object.freeze({
  fast_ema_period: "9",
  slow_ema_period: "21",
  stop_loss_pct: "2",
  take_profit_pct: "4",
  risk_per_trade_pct: "1",
  daily_loss_pause_pct: "3",
  abnormal_move_pct: "10",
});
const PRICED_CRYPTO_ASSETS = [
  { id: "bitcoin", symbol: "BTC", name: "Bitcoin" },
  { id: "ethereum", symbol: "ETH", name: "Ethereum" },
  { id: "tether", symbol: "USDT", name: "Tether" },
  { id: "usd-coin", symbol: "USDC", name: "USD Coin" },
  { id: "litecoin", symbol: "LTC", name: "Litecoin" },
  { id: "binancecoin", symbol: "BNB", name: "BNB" },
  { id: "solana", symbol: "SOL", name: "Solana" },
];
const CONVERTER_ASSETS = [
  ...PRICED_CRYPTO_ASSETS,
  { id: "pry", symbol: "PRY", name: "CoinMaster PRY" },
];
const WATCHLIST_ASSETS = [
  ...PRICED_CRYPTO_ASSETS,
  { id: "pry", symbol: "PRY", name: "CoinMaster PRY" },
];
const DEFAULT_PRY_CONFIG = {
  current_price: "1",
  price_mode: "Auto",
  lower_limit: "0.5",
  upper_limit: "2",
  movement_speed: "0.1",
  volatility: "1",
  paused: false,
};

const renderTransactionStatusBadge = (
  status,
  translate,
  isPendingDeposit = false,
) => {
  const presentation = getTransactionStatusPresentation(status, {
    pendingDeposit: isPendingDeposit,
  });
  return (
    <span className={presentation.className}>
      {translate(presentation.label)}
    </span>
  );
};

const getCryptoPrice = (prices, assetSymbol, currency) => {
  const asset = PRICED_CRYPTO_ASSETS.find(
    (pricedAsset) => pricedAsset.symbol === assetSymbol,
  );

  return asset
    ? prices[asset.id]?.[currency]?.price
    : assetSymbol === "PRY"
      ? prices.pry?.[currency]?.price
      : undefined;
};

const isConverterQuoteExpired = (quote) =>
  !quote?.expiresAt || Date.parse(quote.expiresAt) <= Date.now();

const downloadCsv = (filename, headers, rows) => {
  const escapeCell = (value) => {
    let text = value === null || value === undefined ? "" : String(value);
    if (/^[\t\r=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const contents = [headers, ...rows]
    .map((row) => row.map(escapeCell).join(","))
    .join("\r\n");
  const blob = new Blob([`\uFEFF${contents}`], {
    type: "text/csv;charset=utf-8",
  });
  const url = globalThis.URL.createObjectURL(blob);
  const link = globalThis.document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  globalThis.setTimeout(() => globalThis.URL.revokeObjectURL(url), 0);
};

const requireSupabaseClient = () => {
  if (!supabase) {
    throw new Error("Supabase is not configured for this application.");
  }

  return supabase;
};

const getWatchlistLoadErrorMessage = (error, hasBrowserSettings) => {
  const suffix = hasBrowserSettings
    ? " Browser-saved settings are shown and were not changed."
    : " Any browser-saved settings were preserved.";
  const code = error?.code;
  const status = error?.status;

  if (!supabase) {
    return `Account settings are unavailable because the Supabase connection is not configured.${suffix}`;
  }
  if (code === "42P01" || code === "PGRST205" || status === 404) {
    return `Account settings could not be found. Confirm the watchlist migration is applied to the configured Supabase project.${suffix}`;
  }
  if (code === "42501" || status === 401 || status === 403) {
    return `Supabase denied access to account settings. Check the authenticated role grants and owner-scoped RLS policies.${suffix}`;
  }
  if (
    error instanceof TypeError ||
    /fetch|network/i.test(error?.message || "")
  ) {
    return `Could not connect to account settings. Check the Supabase URL and network connection, then retry.${suffix}`;
  }

  return `Could not load account settings. Check the Supabase connection, watchlist migration, and access policies, then retry.${suffix}`;
};

const parseWatchlistPreferences = (preferences) => {
  if (
    !preferences ||
    !Array.isArray(preferences.watchlist) ||
    !Array.isArray(preferences.alerts) ||
    preferences.watchlist.some(
      (symbol) =>
        !WATCHLIST_ASSETS.some((asset) => asset.symbol === symbol),
    ) ||
    preferences.alerts.some(
      (alert) =>
        !alert ||
        typeof alert.id !== "string" ||
        !WATCHLIST_ASSETS.some((asset) => asset.symbol === alert.symbol) ||
        !["above", "below"].includes(alert.condition) ||
        !DISPLAY_CURRENCIES.includes(alert.currency) ||
        typeof alert.threshold !== "number" ||
        !Number.isFinite(alert.threshold) ||
        alert.threshold <= 0 ||
        !(
          alert.triggeredAt === null || typeof alert.triggeredAt === "string"
        ) ||
        !(
          alert.triggeredPrice === null ||
          (typeof alert.triggeredPrice === "number" &&
            Number.isFinite(alert.triggeredPrice))
        ) ||
        !(
          alert.pushEnabled === undefined ||
          typeof alert.pushEnabled === "boolean"
        ),
    )
  ) {
    throw new Error("Saved watchlist or price alert data is invalid.");
  }

  return {
    watchlist: [...new Set(preferences.watchlist)],
    alerts: preferences.alerts.map((alert) => ({
      ...alert,
      pushEnabled: alert.pushEnabled === true,
    })),
  };
};

const loadLegacyWatchlistPreferences = (userId) => {
  const storedPreferences = globalThis.localStorage.getItem(
    `${WATCHLIST_STORAGE_KEY}.${userId}`,
  );
  if (storedPreferences === null) return null;

  return parseWatchlistPreferences(JSON.parse(storedPreferences));
};

const saveWatchlistPreferencesToSupabase = async (userId, preferences) => {
  const client = requireSupabaseClient();
  const { error } = await client.from("user_watchlist_preferences").upsert(
    {
      user_id: userId,
      watchlist: preferences.watchlist,
      price_alerts: preferences.alerts,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );

  if (error) throw error;
};

const loadWatchlistPreferencesFromSupabase = async (userId) => {
  const client = requireSupabaseClient();
  const { data, error } = await client
    .from("user_watchlist_preferences")
    .select("watchlist, price_alerts")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;

  if (data) {
    return parseWatchlistPreferences({
      watchlist: data.watchlist,
      alerts: data.price_alerts,
    });
  }

  const legacyPreferences = loadLegacyWatchlistPreferences(userId);
  if (!legacyPreferences) {
    return { watchlist: [], alerts: [] };
  }

  const { error: insertError } = await client
    .from("user_watchlist_preferences")
    .insert({
      user_id: userId,
      watchlist: legacyPreferences.watchlist,
      price_alerts: legacyPreferences.alerts,
    });

  if (!insertError) return legacyPreferences;

  if (insertError.code === "23505") {
    const { data: racedData, error: racedReadError } = await client
      .from("user_watchlist_preferences")
      .select("watchlist, price_alerts")
      .eq("user_id", userId)
      .maybeSingle();

    if (!racedReadError && racedData) {
      return parseWatchlistPreferences({
        watchlist: racedData.watchlist,
        alerts: racedData.price_alerts,
      });
    }
    if (racedReadError) throw racedReadError;
  }

  throw insertError;
};

const loadWalletBalances = async (userId) => {
  const client = requireSupabaseClient();
  const { data, error } = await client
    .from("wallet_balances")
    .select("asset, balance, updated_at")
    .eq("user_id", userId)
    .order("asset", { ascending: true });

  if (error) throw error;

  return data || [];
};

const loadTransactionPage = async (
  userId,
  cursor = null,
  typeFilter = "all",
) => {
  let query = requireSupabaseClient()
    .from("transactions")
    .select(
      "id, user_id, type, amount, currency, status, created_at, gross_amount, fee_amount, net_amount, request_kind, request_id, from_asset, from_amount, quote_updated_at",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(TRANSACTION_PAGE_SIZE + 1);

  if (typeFilter !== "all") {
    query = query.eq("type", typeFilter);
  }

  if (cursor) {
    query = query.or(buildTransactionCursorFilter(cursor));
  }

  const { data, error } = await query;
  if (error) {
    return { data: null, error, hasMore: false, nextCursor: null };
  }

  const page = getTransactionPageResult(data || [], TRANSACTION_PAGE_SIZE);
  return {
    ...page,
    error: null,
  };
};

const loadAccountActivity = async (userId, typeFilter = "all") => {
  const client = requireSupabaseClient();
  const [transactionsResult, notificationsResult] = await Promise.all([
    loadTransactionPage(userId, null, typeFilter),
    client
      .from("notifications")
      .select("id, user_id, title, message, created_at, read_at")
      .eq("user_id", userId)
      .is("read_at", null)
      .order("created_at", { ascending: false }),
  ]);

  if (!transactionsResult.error) {
    const depositRequestIds = (transactionsResult.data || [])
      .filter(
        (transaction) =>
          transaction.request_kind === "deposit" && transaction.request_id,
      )
      .map((transaction) => transaction.request_id);
    if (depositRequestIds.length) {
      const { data: depositRequests, error: depositRequestsError } =
        await client
          .from("deposit_requests")
          .select("id, network, destination_address, fee_percent")
          .eq("user_id", userId)
          .in("id", depositRequestIds);
      if (depositRequestsError) {
        return {
          transactionsResult: {
            ...transactionsResult,
            error: depositRequestsError,
          },
          notificationsResult,
        };
      }

      const depositDetailsById = new Map(
        (depositRequests || []).map((request) => [request.id, request]),
      );
      transactionsResult.data = (transactionsResult.data || []).map(
        (transaction) => {
          const depositDetails = depositDetailsById.get(
            transaction.request_id,
          );
          return {
            ...transaction,
            network: depositDetails?.network || null,
            destination_address: depositDetails?.destination_address || null,
            fee_percent: depositDetails?.fee_percent ?? null,
          };
        },
      );
    }
  }

  return { transactionsResult, notificationsResult };
};

const fingerprintTransferPayload = async (payload) => {
  if (!globalThis.crypto?.subtle || !globalThis.TextEncoder) {
    throw new Error("Secure browser cryptography is unavailable.");
  }

  const encodedPayload = new globalThis.TextEncoder().encode(payload);
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    encodedPayload,
  );

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

const formatInputAmount = (amount) =>
  Number.isFinite(amount)
    ? amount
        .toFixed(8)
        .replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1")
    : "";

const formatDisplayInputAmount = (amount) =>
  Number.isFinite(amount)
    ? amount.toLocaleString("en-US", {
        useGrouping: false,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "";

const AssetAmountEntry = ({
  id,
  label,
  asset,
  assetPrecision,
  displayCurrency,
  assetPrice,
  amount,
  onAmountChange,
  onDisplayAmountChange,
  onDenominationChange,
  translate,
  className,
}) => {
  const [denomination, setDenomination] = useState("asset");
  const [draftValue, setDraftValue] = useState(amount || "");
  const inputValue = draftValue;

  const handleInputChange = (value) => {
    setDraftValue(value);
    if (!value.trim()) {
      onAmountChange("");
      onDisplayAmountChange?.("");
      return;
    }
    if (denomination === "asset") {
      onAmountChange(value);
      const displayAmount =
        convertAmountDenomination(
          value,
          "asset",
          "display",
          assetPrice,
        );
      onDisplayAmountChange?.(
        displayAmount === null
          ? ""
          : formatDisplayInputAmount(displayAmount),
      );
      return;
    }

    const convertedAmount = convertAmountDenomination(
      value,
      "display",
      "asset",
      assetPrice,
    );
    const roundedAmount =
      convertedAmount === null
        ? ""
        : formatInputAmount(Number(convertedAmount.toFixed(assetPrecision)));
    onAmountChange(roundedAmount);
    onDisplayAmountChange?.(value);
  };

  const handleDenominationChange = (nextDenomination) => {
    if (!inputValue.trim()) {
      setDenomination(nextDenomination);
      setDraftValue("");
      onDenominationChange?.(nextDenomination);
      return;
    }

    const convertedAmount = convertAmountDenomination(
      inputValue,
      denomination,
      "asset",
      assetPrice,
    );
    if (convertedAmount === null) return;

    const assetAmount =
      denomination === "asset"
        ? inputValue
        : formatInputAmount(Number(convertedAmount.toFixed(assetPrecision)));
    setDenomination(nextDenomination);
    if (nextDenomination === "asset") {
      setDraftValue(assetAmount);
      onDisplayAmountChange?.(
        formatDisplayInputAmount(
          Number(assetAmount) * assetPrice,
        ),
      );
    } else {
      const displayAmount =
        formatDisplayInputAmount(Number(assetAmount) * assetPrice);
      setDraftValue(displayAmount);
      onDisplayAmountChange?.(displayAmount);
    }
    onAmountChange(assetAmount);
    onDenominationChange?.(nextDenomination);
  };

  const assetAmount = (() => {
    if (denomination === "asset") return Number(inputValue);
    const convertedAmount = convertAmountDenomination(
      inputValue,
      "display",
      "asset",
      assetPrice,
    );
    return convertedAmount === null
      ? null
      : Number(convertedAmount.toFixed(assetPrecision));
  })();
  const equivalentAmount =
    denomination === "asset"
      ? convertAmountDenomination(
          inputValue,
          "asset",
          "display",
          assetPrice,
        )
      : assetAmount;

  return (
    <div>
      <label htmlFor={id} className="block text-xs text-zinc-400">
        {translate(label)}
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id={id}
          type="text"
          pattern="[0-9]*([.,][0-9]*)?"
          inputMode="decimal"
          required
          value={inputValue}
          onChange={(event) => handleInputChange(event.target.value)}
          onBlur={() => {
            if (denomination === "display") {
              const normalized = normalizeDisplayAmountInput(inputValue);
              setDraftValue(normalized);
              onDisplayAmountChange?.(normalized);
            }
          }}
          placeholder="0"
          className={className}
        />
        <label className="sr-only" htmlFor={`${id}-denomination`}>
          {translate("Amount denomination")}
        </label>
        <select
          id={`${id}-denomination`}
          value={denomination}
          onChange={(event) =>
            handleDenominationChange(event.target.value)
          }
          className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-900 px-2 text-xs text-zinc-200"
        >
          <option value="asset">{asset}</option>
          <option value="display">{displayCurrency}</option>
        </select>
      </div>
      <p className="mt-1 text-[10px] text-zinc-500" aria-live="polite">
        {Number.isFinite(equivalentAmount) && equivalentAmount > 0
          ? denomination === "asset"
            ? `${translate("Equivalent amount")}: ${translate(displayCurrency)} ${formatInputAmount(equivalentAmount)}`
            : `${translate("Equivalent amount")}: ${formatInputAmount(assetAmount)} ${asset}`
          : translate("Price unavailable")}
      </p>
    </div>
  );
};

const AddressCopyButton = ({ address, translate }) => {
  const [copyResult, setCopyResult] = useState(null);
  const copyStatus =
    copyResult?.address === address ? copyResult.status : "";

  const handleCopy = async () => {
    try {
      await copyAddressToClipboard(address);
      setCopyResult({ address, status: "Copied" });
    } catch (error) {
      console.error("Copy address error:", error);
      setCopyResult({
        address,
        status: "Could not copy address. Copy it manually.",
      });
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void handleCopy()}
        disabled={!address}
        className="shrink-0 rounded-lg border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {translate("Copy Address")}
      </button>
      {copyStatus && (
        <span
          role={
            copyStatus === "Copied"
              ? "status"
              : "alert"
          }
          className={
            copyStatus === "Copied"
              ? "text-xs text-emerald-300"
              : "text-xs text-rose-300"
          }
        >
          {translate(copyStatus)}
        </span>
      )}
    </span>
  );
};

export default function CoinMasterApp({ initialMarketCoinId = null } = {}) {
  // Onboarding & Auth Flow States
  // Steps: 'landing' -> 'country-lang' -> 'auth' -> 'app'
  const [onboardingStage, setOnboardingStage] = useState("landing");
  const landingPreferencesJson = useSyncExternalStore(
    subscribeToLandingPreferences,
    getLandingPreferencesSnapshot,
    () => DEFAULT_LANDING_PREFERENCES,
  );
  const {
    country: selectedCountry,
    language: selectedLanguage,
    currency: selectedCurrency,
  } = JSON.parse(landingPreferencesJson);
  const tx = (text) => translateAppText(selectedLanguage, text);
  const selectedPlan = useSyncExternalStore(
    selectedPlanStore.subscribe,
    selectedPlanStore.getSnapshot,
    () => null,
  );
  const appLocale = resolveAppLocale(selectedLanguage, selectedCountry);
  const formatCurrency = (value, currency) =>
    formatCurrencyValue(value, currency, appLocale, tx("Price unavailable"));
  const formatAssetAmount = (value) => formatAssetAmountValue(value, appLocale);
  const formatFinancialAmount = (value) =>
    formatFinancialAmountValue(value, appLocale);
  const formatTransactionAmount = (transaction) =>
    ["deposit", "withdrawal"].includes(transaction.type)
      ? formatFinancialAmount(transaction.amount)
      : formatAssetAmount(transaction.amount);
  const formatDate = (value) =>
    formatDateValue(value, appLocale) || tx("Date unavailable");
  const formatDateTime = (value) =>
    formatDateTimeValue(value, appLocale) || tx("Date unavailable");
  const [landingPreferenceError, setLandingPreferenceError] = useState("");
  const [authMode, setAuthMode] = useState("login"); // 'login' or 'signup'
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authPasswordConfirmation, setAuthPasswordConfirmation] = useState("");
  const [authFirstName, setAuthFirstName] = useState("");
  const [authLastName, setAuthLastName] = useState("");
  const [authUsername, setAuthUsername] = useState("");
  const [authDateOfBirth, setAuthDateOfBirth] = useState("");
  const [authError, setAuthError] = useState("");
  const [authSuccess, setAuthSuccess] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [canResendConfirmation, setCanResendConfirmation] = useState(false);

  // Supabase User Session State
  const [user, setUser] = useState(null);
  const [userLoading, setUserLoading] = useState(true);
  const [authSessionError, setAuthSessionError] = useState("");
  const [recoverySessionValid, setRecoverySessionValid] = useState(false);
  const currentUserIdRef = useRef(null);
  const transactionPageRequestVersionRef = useRef(0);
  const authEventVersionRef = useRef(0);
  const authMountedRef = useRef(false);
  const deviceActivityRef = useRef(null);
  const deviceActivityRequestVersionRef = useRef(0);
  const deviceHistoryRequestVersionRef = useRef(0);
  const [deviceActivitySession, setDeviceActivitySession] = useState(null);

  // App Navigation & UI States
  const [activeTab, setActiveTab] = useState("dashboard");
  const [navigationPreferenceError, setNavigationPreferenceError] =
    useState("");
  const [walletSubTab, setWalletSubTab] = useState("deposit");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileNavigationRef = useRef(null);
  const withdrawalDialogRef = useRef(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);

  // Database Data States
  const [transactions, setTransactions] = useState([]);
  const [depositPollingUserId, setDepositPollingUserId] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [transactionsLoading, setTransactionsLoading] = useState(false);
  const [transactionsLoadingMore, setTransactionsLoadingMore] = useState(false);
  const [csvExportError, setCsvExportError] = useState("");
  const [portfolioData, setPortfolioData] = useState(null);
  const [portfolioLoading, setPortfolioLoading] = useState(false);
  const [portfolioError, setPortfolioError] = useState("");
  const [portfolioRefreshKey, setPortfolioRefreshKey] = useState(0);
  const [portfolioStale, setPortfolioStale] = useState(false);
  const [portfolioUpdatedAt, setPortfolioUpdatedAt] = useState(null);
  const [portfolioBasisDrafts, setPortfolioBasisDrafts] = useState({});
  const [portfolioBasisSavingAsset, setPortfolioBasisSavingAsset] =
    useState(null);
  const [portfolioBasisMessage, setPortfolioBasisMessage] = useState("");
  const [transactionsHaveMore, setTransactionsHaveMore] = useState(false);
  const [transactionCursor, setTransactionCursor] = useState(null);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [transactionsError, setTransactionsError] = useState("");
  const [transactionsMoreError, setTransactionsMoreError] = useState("");
  const [notificationsError, setNotificationsError] = useState("");
  const [transactionTypeFilter, setTransactionTypeFilter] = useState("all");
  const [expandedTransactionId, setExpandedTransactionId] = useState(null);
  const [supportRequests, setSupportRequests] = useState([]);
  const [supportRequestsLoading, setSupportRequestsLoading] = useState(false);
  const [supportRequestsError, setSupportRequestsError] = useState("");
  const [supportRequestsRetryKey, setSupportRequestsRetryKey] = useState(0);
  const [supportSubject, setSupportSubject] = useState("");
  const [supportCategory, setSupportCategory] = useState("account");
  const [supportMessage, setSupportMessage] = useState("");
  const [supportSubmitting, setSupportSubmitting] = useState(false);
  const [supportSuccess, setSupportSuccess] = useState("");
  const [supportError, setSupportError] = useState("");
  const [depositAsset, setDepositAsset] = useState("BTC");
  const [depositNetwork, setDepositNetwork] = useState(
    WITHDRAWAL_NETWORKS.BTC[0],
  );
  const [depositReferenceAddress, setDepositReferenceAddress] = useState("");
  const [depositSubmitting, setDepositSubmitting] = useState(false);

  // Wallet balances are loaded for the signed-in user from Supabase.
  const [walletBalances, setWalletBalances] = useState([]);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState("");
  const [cryptoPrices, setCryptoPrices] = useState({});
  const [priceCurrencyCodes, setPriceCurrencyCodes] = useState([]);
  const [priceLoading, setPriceLoading] = useState(false);
  const [priceError, setPriceError] = useState("");
  const [pricesUpdatedAt, setPricesUpdatedAt] = useState(null);
  const [pricesStale, setPricesStale] = useState(false);
  const cryptoPricesRef = useRef({});
  const [displayCurrency, setDisplayCurrency] = useState("USD");
  const [priceRefreshKey, setPriceRefreshKey] = useState(0);
  const [marketCoins, setMarketCoins] = useState([]);
  const [marketGlobal, setMarketGlobal] = useState(null);
  const [marketLoading, setMarketLoading] = useState(false);
  const [marketError, setMarketError] = useState("");
  const [marketUpdatedAt, setMarketUpdatedAt] = useState(null);
  const [marketStale, setMarketStale] = useState(false);
  const [marketRefreshKey, setMarketRefreshKey] = useState(0);
  const [marketNews, setMarketNews] = useState([]);
  const [marketNewsLoading, setMarketNewsLoading] = useState(false);
  const [marketNewsError, setMarketNewsError] = useState("");
  const [marketNewsUpdatedAt, setMarketNewsUpdatedAt] = useState(null);
  const [marketNewsStale, setMarketNewsStale] = useState(false);
  const [marketNewsRefreshKey, setMarketNewsRefreshKey] = useState(0);
  const [marketSearch, setMarketSearch] = useState("");
  const [marketFilter, setMarketFilter] = useState("all");
  const [marketSort, setMarketSort] = useState("market_cap_desc");
  const [selectedMarketCoin, setSelectedMarketCoin] = useState(null);
  const [marketChart, setMarketChart] = useState([]);
  const [marketChartLoading, setMarketChartLoading] = useState(false);
  const [marketChartError, setMarketChartError] = useState("");
  const [marketChartUpdatedAt, setMarketChartUpdatedAt] = useState(null);
  const [marketChartStale, setMarketChartStale] = useState(false);
  const [marketChartTimeframe, setMarketChartTimeframe] = useState("1D");
  const [pryPublicConfig, setPryPublicConfig] = useState(null);
  const [pryPriceHistory, setPryPriceHistory] = useState([]);
  const [pryPublicError, setPryPublicError] = useState("");
  const [pryRefreshKey, setPryRefreshKey] = useState(0);
  const [accountProfile, setAccountProfile] = useState(null);
  const [accountProfileLoading, setAccountProfileLoading] = useState(false);
  const [accountProfileSaving, setAccountProfileSaving] = useState(false);
  const [accountProfileMessage, setAccountProfileMessage] = useState("");
  const [accountProfileError, setAccountProfileError] = useState("");
  const [subscriptionCheckoutPlan, setSubscriptionCheckoutPlan] =
    useState(null);
  const [subscriptionPaymentOptions, setSubscriptionPaymentOptions] =
    useState([]);
  const [subscriptionPaymentOptionsLoading, setSubscriptionPaymentOptionsLoading] =
    useState(false);
  const [subscriptionPaymentOptionsError, setSubscriptionPaymentOptionsError] =
    useState("");
  const [subscriptionPaymentAsset, setSubscriptionPaymentAsset] = useState("");
  const [subscriptionPaymentNetwork, setSubscriptionPaymentNetwork] =
    useState("");
  const [subscriptionStatus, setSubscriptionStatus] = useState(null);
  const [subscriptionLoading, setSubscriptionLoading] = useState(false);
  const [subscriptionError, setSubscriptionError] = useState("");
  const [subscriptionActionMessage, setSubscriptionActionMessage] =
    useState("");
  const [subscriptionRefreshKey, setSubscriptionRefreshKey] = useState(0);
  const [subscriptionBusy, setSubscriptionBusy] = useState(false);
  const [botStatus, setBotStatus] = useState(null);
  const [botConfigDraft, setBotConfigDraft] = useState({});
  const [botConfigSaving, setBotConfigSaving] = useState(false);
  const [botLoading, setBotLoading] = useState(false);
  const [botBusy, setBotBusy] = useState(false);
  const [botError, setBotError] = useState("");
  const [botMessage, setBotMessage] = useState("");
  const [botRefreshKey, setBotRefreshKey] = useState(0);
  const [adminSubscriptionRequests, setAdminSubscriptionRequests] = useState(
    [],
  );
  const [adminReserveBalance, setAdminReserveBalance] = useState(null);
  const [adminSubscriptionLoading, setAdminSubscriptionLoading] =
    useState(false);
  const [adminSubscriptionError, setAdminSubscriptionError] = useState("");
  const [adminSubscriptionMessage, setAdminSubscriptionMessage] = useState("");
  const [adminSubscriptionRefreshKey, setAdminSubscriptionRefreshKey] =
    useState(0);
  const [adminSubscriptionBusyId, setAdminSubscriptionBusyId] = useState(null);
  const [adminSubscriptionReason, setAdminSubscriptionReason] = useState("");
  const [adminReserveAmount, setAdminReserveAmount] = useState("");
  const [adminReserveReason, setAdminReserveReason] = useState("");
  const [adminReserveSubmitting, setAdminReserveSubmitting] = useState(false);
  const subscriptionRequestActionIdsRef = useRef(new Map());
  const subscriptionReviewActionIdsRef = useRef(new Map());
  const [watchlistSymbols, setWatchlistSymbols] = useState([]);
  const [priceAlerts, setPriceAlerts] = useState([]);
  const [alertAssetSymbol, setAlertAssetSymbol] = useState("BTC");
  const [alertCondition, setAlertCondition] = useState("above");
  const [alertThreshold, setAlertThreshold] = useState("");
  const [alertSendPush, setAlertSendPush] = useState(false);
  const [pushSubscriptionCount, setPushSubscriptionCount] = useState(0);
  const [pushThisDeviceEnabled, setPushThisDeviceEnabled] = useState(false);
  const [pushSubscriptionLoading, setPushSubscriptionLoading] = useState(false);
  const [pushSubscriptionSaving, setPushSubscriptionSaving] = useState(false);
  const [pushSubscriptionError, setPushSubscriptionError] = useState("");
  const [watchlistError, setWatchlistError] = useState("");
  const [watchlistUsingBrowserFallback, setWatchlistUsingBrowserFallback] =
    useState(false);
  const [watchlistLoading, setWatchlistLoading] = useState(false);
  const [watchlistSaving, setWatchlistSaving] = useState(false);
  const [watchlistSavePending, setWatchlistSavePending] = useState(false);
  const [watchlistRetryKey, setWatchlistRetryKey] = useState(0);
  const [watchlistOwnerId, setWatchlistOwnerId] = useState(null);
  const watchlistLoadRequestRef = useRef(0);
  const watchlistOwnerRef = useRef(null);
  const watchlistSavingRef = useRef(false);
  const watchlistSavingOwnerRef = useRef(null);
  const pendingWatchlistSaveRef = useRef(null);
  const watchlistSymbolsRef = useRef([]);
  const priceAlertsRef = useRef([]);
  const [transferEmail, setTransferEmail] = useState("");
  const [transferAsset, setTransferAsset] = useState("USDT");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferLoading, setTransferLoading] = useState(false);
  const [transferMessage, setTransferMessage] = useState("");
  const transferInFlightRef = useRef(false);
  const [walletIdCopied, setWalletIdCopied] = useState(false);
  const [walletIdCopyMessage, setWalletIdCopyMessage] = useState("");
  const [adminCreditLookupBy, setAdminCreditLookupBy] = useState("email");
  const [adminCreditIdentifier, setAdminCreditIdentifier] = useState("");
  const [adminCreditRecipient, setAdminCreditRecipient] = useState(null);
  const [adminCreditConfirmed, setAdminCreditConfirmed] = useState(false);
  const [adminCreditAsset, setAdminCreditAsset] = useState("USDT");
  const [adminCreditAmount, setAdminCreditAmount] = useState("");
  const [adminCreditLoading, setAdminCreditLoading] = useState(false);
  const [adminCreditMessage, setAdminCreditMessage] = useState("");
  const adminCreditInFlightRef = useRef(false);

  // Trade preview state; no order execution is connected.
  const [tradeAction, setTradeAction] = useState("buy");
  const [selectedAsset, setSelectedAsset] = useState({
    symbol: "BTC",
    name: "Bitcoin",
  });
  const [selectedDestinationAsset, setSelectedDestinationAsset] = useState({
    symbol: "ETH",
    name: "Ethereum",
  });
  const [tradeAmount, setTradeAmount] = useState("");
  const [converterFromAsset, setConverterFromAsset] = useState("BTC");
  const [converterToAsset, setConverterToAsset] = useState("ETH");
  const [converterAmount, setConverterAmount] = useState("");
  const [converterQuote, setConverterQuote] = useState(null);
  const [converterQuoteLoading, setConverterQuoteLoading] = useState(false);
  const [converterQuoteError, setConverterQuoteError] = useState("");
  const [converterQuoteRefreshKey, setConverterQuoteRefreshKey] = useState(0);
  const [converterConfirmationOpen, setConverterConfirmationOpen] =
    useState(false);
  const [converterSubmitting, setConverterSubmitting] = useState(false);
  const [converterMessage, setConverterMessage] = useState("");
  const converterRequestIdRef = useRef(null);
  const [hideChart, setHideChart] = useState(false);

  // Deposits are credited by administrators after request review.
  const [depositStep, setDepositStep] = useState(1);
  const [depositAmount, setDepositAmount] = useState("");
  const [depositDisplayAmount, setDepositDisplayAmount] = useState("");
  const [depositAmountDenomination, setDepositAmountDenomination] =
    useState("asset");
  const [depositValidationError, setDepositValidationError] = useState("");
  const [depositFeePercent, setDepositFeePercent] = useState(null);
  const [depositFeeLoading, setDepositFeeLoading] = useState(false);
  const [depositFeeError, setDepositFeeError] = useState("");

  // Withdrawal requests intentionally stop after review without a financial operation.
  const [withdrawStep, setWithdrawStep] = useState(1);
  const [withdrawMethod, setWithdrawMethod] = useState("");
  const [withdrawNetwork, setWithdrawNetwork] = useState("");
  const [withdrawAddress, setWithdrawAddress] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawValidationError, setWithdrawValidationError] = useState("");
  const [withdrawErrorModal, setWithdrawErrorModal] = useState(false);
  const [withdrawSubmitting, setWithdrawSubmitting] = useState(false);
  const [withdrawStopped, setWithdrawStopped] = useState(false);
  const [backendSection, setBackendSection] = useState("overview");
  const [backendRequests, setBackendRequests] = useState([]);
  const [backendHistory, setBackendHistory] = useState([]);
  const [backendOverview, setBackendOverview] = useState(null);
  const [backendLoading, setBackendLoading] = useState(false);
  const [backendError, setBackendError] = useState("");
  const [backendRequestKind, setBackendRequestKind] = useState("all");
  const [backendStatusFilter, setBackendStatusFilter] = useState("all");
  const [backendSearch, setBackendSearch] = useState("");
  const [backendHasMore, setBackendHasMore] = useState(false);
  const [backendOffset, setBackendOffset] = useState(0);
  const [backendRefreshKey, setBackendRefreshKey] = useState(0);
  const [backendBusyRequestId, setBackendBusyRequestId] = useState(null);
  const [backendActionMessage, setBackendActionMessage] = useState("");
  const [backendDeclineId, setBackendDeclineId] = useState(null);
  const [backendDeclineReason, setBackendDeclineReason] = useState("");
  const [deviceActivityDevices, setDeviceActivityDevices] = useState([]);
  const [deviceActivityTotal, setDeviceActivityTotal] = useState(0);
  const [deviceActivityHasMore, setDeviceActivityHasMore] = useState(false);
  const [deviceActivityLoading, setDeviceActivityLoading] = useState(false);
  const [deviceActivityLoadingMore, setDeviceActivityLoadingMore] =
    useState(false);
  const [deviceActivityError, setDeviceActivityError] = useState("");
  const [expandedDeviceActivityId, setExpandedDeviceActivityId] =
    useState(null);
  const [deviceActivityVisits, setDeviceActivityVisits] = useState([]);
  const [deviceActivityVisitsTotal, setDeviceActivityVisitsTotal] = useState(0);
  const [deviceActivityVisitsHasMore, setDeviceActivityVisitsHasMore] =
    useState(false);
  const [deviceActivityVisitsLoading, setDeviceActivityVisitsLoading] =
    useState(false);
  const [deviceActivityVisitsLoadingMore, setDeviceActivityVisitsLoadingMore] =
    useState(false);
  const [deviceActivityVisitsError, setDeviceActivityVisitsError] =
    useState("");
  const [pryConfig, setPryConfig] = useState(DEFAULT_PRY_CONFIG);
  const [pryConfigLoading, setPryConfigLoading] = useState(false);
  const [pryConfigSaving, setPryConfigSaving] = useState(false);
  const [pryConfigError, setPryConfigError] = useState("");
  const [pryConfigMessage, setPryConfigMessage] = useState("");
  const [adminDepositFeeDraft, setAdminDepositFeeDraft] = useState("");
  const [adminDepositFeeSaving, setAdminDepositFeeSaving] = useState(false);
  const backendRequestVersionRef = useRef(0);
  useAccessibleDialog(mobileMenuOpen, mobileNavigationRef, () =>
    setMobileMenuOpen(false),
  );
  useAccessibleDialog(withdrawErrorModal, withdrawalDialogRef, () =>
    setWithdrawErrorModal(false),
  );
  const isAdmin =
    user?.app_metadata?.admin === true || user?.app_metadata?.admin === "true";

  useEffect(() => {
    let active = true;

    void Promise.resolve()
      .then(async () => {
        if (!active) return;
        const existing = deviceActivityRef.current;
        const session =
          existing || {
            deviceId: getPersistentDeviceActivityId(),
            visitId: globalThis.crypto.randomUUID(),
          };
        deviceActivityRef.current = session;
        const deviceLabel = await detectDeviceActivityLabel();
        if (!active) return;
        const { error } = await requireSupabaseClient().rpc(
          "record_device_activity_visit",
          {
            p_device_uuid: session.deviceId,
            p_visit_uuid: session.visitId,
            p_device_label: deviceLabel,
          },
        );
        if (error) throw error;
        if (active) setDeviceActivitySession(session);
      })
      .catch((error) => {
        if (!active) return;
        console.error("Device activity startup recording error:", error);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!deviceActivitySession) return undefined;

    let active = true;
    let requestInFlight = false;
    const updateLastActivity = async () => {
      if (
        !active ||
        requestInFlight ||
        globalThis.document.visibilityState !== "visible"
      ) {
        return;
      }
      requestInFlight = true;
      try {
        const { error } = await requireSupabaseClient().rpc(
          "touch_device_activity_visit",
          {
            p_device_uuid: deviceActivitySession.deviceId,
            p_visit_uuid: deviceActivitySession.visitId,
          },
        );
        if (error) throw error;
      } catch (error) {
        console.error("Device activity update error:", error);
      } finally {
        requestInFlight = false;
      }
    };
    const handleVisibilityChange = () => {
      if (globalThis.document.visibilityState === "visible") {
        void updateLastActivity();
      }
    };
    const interval = globalThis.setInterval(updateLastActivity, 5 * 60_000);
    globalThis.document.addEventListener(
      "visibilitychange",
      handleVisibilityChange,
    );

    return () => {
      active = false;
      globalThis.clearInterval(interval);
      globalThis.document.removeEventListener(
        "visibilitychange",
        handleVisibilityChange,
      );
    };
  }, [deviceActivitySession]);

  useEffect(() => {
    if (!user?.id || !deviceActivitySession) return undefined;

    let active = true;
    void Promise.resolve()
      .then(() =>
        requireSupabaseClient().rpc("link_device_activity_visit", {
          p_device_uuid: deviceActivitySession.deviceId,
          p_visit_uuid: deviceActivitySession.visitId,
        }),
      )
      .then(({ error }) => {
        if (error) throw error;
      })
      .catch((error) => {
        if (!active) return;
        console.error("Device activity account link error:", error);
      });

    return () => {
      active = false;
    };
  }, [deviceActivitySession, user?.id]);

  useEffect(() => {
    cryptoPricesRef.current = cryptoPrices;
  }, [cryptoPrices]);

  const updateLandingPreference = async (key, value) => {
    const nextCountry =
      key === "country"
        ? normalizeCountryCode(value)
        : normalizeCountryCode(selectedCountry);
    const nextLanguage =
      key === "country"
        ? getCountryDefaultLanguage(nextCountry)
        : key === "language"
          ? value
          : selectedLanguage;
    const nextCurrency =
      key === "country"
        ? getCountryDefaultCurrency(nextCountry)
        : key === "currency"
          ? value
          : selectedCurrency;

    try {
      saveLandingPreferences(nextCountry, nextLanguage, nextCurrency);
      if (key === "currency" || key === "country") {
        setDisplayCurrency(nextCurrency);
      }
      setLandingPreferenceError("");
      if (user?.id) {
        const { error } = await requireSupabaseClient().rpc(
          "save_account_preferences",
          {
            p_country_code: nextCountry,
            p_language: nextLanguage,
            p_currency_code: nextCurrency,
          },
        );
        if (error) throw error;
      }
    } catch (err) {
      console.error("Landing preferences save error:", err);
      setLandingPreferenceError(
        user?.id
          ? "Your preference could not be saved to your account. Retry or check your connection."
          : "Your selection applies for this visit but could not be saved.",
      );
    }
  };

  const handleAccountPreferencesSave = async (event) => {
    event.preventDefault();
    if (!user?.id || !accountProfile || accountProfileSaving) return;

    setAccountProfileSaving(true);
    setAccountProfileError("");
    setAccountProfileMessage("");
    try {
      const country = normalizeCountryCode(accountProfile.country_code);
      const language = accountProfile.preferred_language;
      const currency = accountProfile.currency_code;
      const { data, error } = await requireSupabaseClient().rpc(
        "save_account_preferences",
        {
          p_country_code: country,
          p_language: language,
          p_currency_code: currency,
        },
      );
      if (error) throw error;

      saveLandingPreferences(country, language, currency);
      setDisplayCurrency(currency);
      setAccountProfile((current) => ({
        ...(current || {}),
        ...(data && typeof data === "object" ? data : {}),
      }));
      setAccountProfileMessage("Account preferences saved.");
    } catch (error) {
      console.error("Account preferences save error:", error);
      setAccountProfileError(
        formatSupabaseError(error, "Could not save account preferences."),
      );
    } finally {
      setAccountProfileSaving(false);
    }
  };

  useEffect(() => {
    globalThis.document.documentElement.lang = appLocale;
  }, [appLocale]);

  useEffect(() => {
    const failureKind = getPasswordRecoveryFailureKind(
      globalThis.location.href,
    );
    if (!failureKind) return undefined;

    try {
      globalThis.sessionStorage.removeItem(PASSWORD_RECOVERY_STATE_STORAGE_KEY);
    } catch (err) {
      console.error("Password recovery state cleanup error:", err);
    }
    globalThis.history.replaceState(
      globalThis.history.state,
      "",
      clearPasswordRecoveryCallbackFromUrl(globalThis.location.href),
    );

    const timer = globalThis.setTimeout(() => {
      setAuthMode("recovery");
      setOnboardingStage("auth");
      setAuthError(
        failureKind === "expired"
          ? "This link is invalid or has expired. Request a new link and try again."
          : "This password reset link could not be verified. Request a new link and try again.",
      );
      setAuthSuccess("");
      setCanResendConfirmation(false);
    }, 0);

    return () => globalThis.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    const userId = user.id;
    const metadata = user.user_metadata || {};
    let localPreferences = {};
    try {
      const savedPreferences = JSON.parse(getLandingPreferencesSnapshot());
      localPreferences =
        savedPreferences &&
        typeof savedPreferences === "object" &&
        !Array.isArray(savedPreferences)
          ? savedPreferences
          : {};
    } catch (error) {
      console.error("Local account preference parse error:", error);
    }

    const metadataCountry = normalizeCountryCode(
      metadata.country_code || metadata.country,
    );
    const fallbackCountry =
      metadataCountry || normalizeCountryCode(localPreferences.country);
    const fallbackLanguage = LANDING_LANGUAGES.some(
      (language) => language.value === metadata.preferred_language,
    )
      ? metadata.preferred_language
      : LANDING_LANGUAGES.some(
            (language) => language.value === localPreferences.language,
          )
        ? localPreferences.language
        : getCountryDefaultLanguage(fallbackCountry);
    const fallbackCurrency = DISPLAY_CURRENCIES.includes(
      metadata.currency_code || localPreferences.currency,
    )
      ? metadata.currency_code || localPreferences.currency
      : fallbackCountry
        ? getCountryDefaultCurrency(fallbackCountry)
        : "USD";

    const loadPreferences = async () => {
      let profile = null;
      let profileReadError = null;
      setAccountProfileLoading(true);
      try {
        const { data, error } = await requireSupabaseClient().rpc(
          "get_my_account_profile",
        );
        if (error) throw error;
        if (!data || typeof data !== "object") {
          throw new Error("The account preference response was invalid.");
        }
        profile = data;
      } catch (error) {
        profileReadError = error;
        console.error("Account preference load error:", error);
      }

      if (!active || currentUserIdRef.current !== userId) return;

      if (!profileReadError && profile) {
        setAccountProfile(profile);
      }
      setAccountProfileLoading(false);

      const country = normalizeCountryCode(
        profile?.country_code || fallbackCountry,
      );
      const language = LANDING_LANGUAGES.some(
        (option) => option.value === profile?.preferred_language,
      )
        ? profile.preferred_language
        : fallbackLanguage;
      const currency = DISPLAY_CURRENCIES.includes(profile?.currency_code)
        ? profile.currency_code
        : fallbackCurrency;

      try {
        saveLandingPreferences(country, language, currency);
        setDisplayCurrency(currency);
        setLandingPreferenceError(
          profileReadError
            ? "Account preferences could not be loaded from your account. Local preferences are shown; changes may not sync across devices."
            : "",
        );
      } catch (error) {
        console.error("Account preference restore error:", error);
        setLandingPreferenceError(
          "Account preferences could not be stored in this browser.",
        );
      }

      if (
        !profileReadError &&
        country &&
        (!profile?.country_code || !profile?.currency_code)
      ) {
        try {
          const { error } = await requireSupabaseClient().rpc(
            "save_account_preferences",
            {
              p_country_code: country,
              p_language: language,
              p_currency_code: currency,
            },
          );
          if (error) throw error;
        } catch (error) {
          if (!active || currentUserIdRef.current !== userId) return;
          console.error("Legacy account preference migration error:", error);
          setLandingPreferenceError(
            "Account preferences could not be saved to your account.",
          );
        }
      }
    };

    void loadPreferences();
    return () => {
      active = false;
    };
  }, [user?.id, user?.user_metadata]);

  useEffect(() => {
    if (!user?.id) return undefined;
    const controller = new AbortController();
    let active = true;

    const loadSupportedCurrencies = async () => {
      try {
        const response = await fetch(
          `${MARKET_DATA_API_URL}?type=currencies`,
          {
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (!response.ok) {
          throw new Error(
            `Supported currency request failed (${response.status}).`,
          );
        }
        const result = await response.json();
        const responseData = result?.data;
        if (!Array.isArray(responseData)) {
          throw new Error("Supported currency response was invalid.");
        }
        const supported = new Set(
          responseData
            .filter((currency) => typeof currency === "string")
            .map((currency) => currency.toUpperCase()),
        );
        const currencyCodes = DISPLAY_CURRENCIES.filter((currency) =>
          supported.has(currency),
        );
        if (currencyCodes.length === 0) {
          throw new Error("No supported price currencies were returned.");
        }
        if (active && currentUserIdRef.current === user.id) {
          setPriceCurrencyCodes(currencyCodes);
          setPriceError("");
        }
      } catch (error) {
        if (!active || error?.name === "AbortError") return;
        console.error("Supported display currency load error:", error);
        setPriceCurrencyCodes([]);
        setPriceError(
          "Supported price currencies could not be loaded. Fiat prices are temporarily unavailable.",
        );
      }
    };

    void loadSupportedCurrencies();
    return () => {
      active = false;
      controller.abort();
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return undefined;
    if (priceCurrencyCodes.length === 0) return undefined;

    const controller = new AbortController();
    let active = true;
    let requestInFlight = false;

    const fetchPrices = async () => {
      if (requestInFlight) return;

      requestInFlight = true;
      setPriceLoading(true);
      setPriceError("");

      const params = new URLSearchParams({
        type: "prices",
        ids: PRICED_CRYPTO_ASSETS.map((asset) => asset.id).join(","),
        vs_currencies: priceCurrencyCodes
          .map((currency) => currency.toLowerCase())
          .join(","),
      });

      try {
        const response = await fetch(
          `${MARKET_DATA_API_URL}?${params.toString()}`,
          { cache: "no-store", signal: controller.signal },
        );

        if (!response.ok) {
          throw new Error(`Public price request failed (${response.status}).`);
        }

        const result = await response.json();
        const responseData = result?.data;
        if (!responseData || typeof responseData !== "object") {
          throw new Error(result?.error || "Public price response was invalid.");
        }
        const nextPrices = {};

        for (const asset of PRICED_CRYPTO_ASSETS) {
          const assetData = responseData[asset.id];
          if (!assetData) {
            throw new Error(`Public price response omitted ${asset.symbol}.`);
          }

          const pricesByCurrency = {};
          for (const currency of priceCurrencyCodes) {
            const currencyKey = currency.toLowerCase();
            const price = assetData[currencyKey];
            const change = assetData[`${currencyKey}_24h_change`];

            if (
              typeof price === "number" &&
              Number.isFinite(price) &&
              price > 0
            ) {
              pricesByCurrency[currency] = {
                price,
                change:
                  typeof change === "number" && Number.isFinite(change)
                    ? change
                    : null,
              };
            }
          }
          if (Object.keys(pricesByCurrency).length === 0) {
            throw new Error(
              `Public price response included no supported ${asset.symbol} prices.`,
            );
          }

          nextPrices[asset.id] = pricesByCurrency;
        }

        if (active && currentUserIdRef.current === user.id) {
          setCryptoPrices((current) => ({ ...current, ...nextPrices }));
          const updatedAt = result.providerUpdatedAt || result.updatedAt;
          setPricesUpdatedAt(updatedAt ? new Date(updatedAt) : null);
          setPricesStale(result.stale === true);
          setPriceError(result.error || "");
        }
      } catch (err) {
        if (!active || err?.name === "AbortError") return;

        console.error("Public crypto price fetch error:", err);
        setPricesStale(true);
        setPriceError(
          err?.message || "Public crypto prices could not be loaded.",
        );
      } finally {
        requestInFlight = false;
        if (active) setPriceLoading(false);
      }
    };

    fetchPrices();
    const interval = globalThis.setInterval(
      fetchPrices,
      PRICE_REFRESH_INTERVAL_MS,
    );

    return () => {
      active = false;
      controller.abort();
      globalThis.clearInterval(interval);
    };
  }, [priceCurrencyCodes, priceRefreshKey, user?.id]);

  useEffect(() => {
    const userId = user?.id;
    if (!userId) return undefined;

    const controller = new AbortController();
    let active = true;

    const fetchMarketOverview = async () => {
      setMarketLoading(true);
      setMarketError("");
      const currency = displayCurrency.toLowerCase();

      try {
        const [marketResponse, globalResponse] = await Promise.all([
          fetch(`${MARKET_DATA_API_URL}?${new URLSearchParams({
            type: "markets",
            currency,
          })}`,
            { cache: "no-store", signal: controller.signal },
          ),
          fetch(`${MARKET_DATA_API_URL}?type=global`, {
            cache: "no-store",
            signal: controller.signal,
          }),
        ]);

        if (!marketResponse.ok || !globalResponse.ok) {
          throw new Error("Public crypto market data could not be loaded.");
        }

        const [marketsResult, globalResult] = await Promise.all([
          marketResponse.json(),
          globalResponse.json(),
        ]);
        if (
          !Array.isArray(marketsResult?.data) ||
          !globalResult?.data ||
          typeof globalResult.data !== "object"
        ) {
          throw new Error(
            marketsResult?.error ||
              globalResult?.error ||
              "Public market response was invalid.",
          );
        }
        if (!active || currentUserIdRef.current !== userId) return;

        const updateTimes = [
          marketsResult.providerUpdatedAt || marketsResult.updatedAt,
          globalResult.providerUpdatedAt || globalResult.updatedAt,
        ]
          .filter(Boolean)
          .map((value) => new Date(value).getTime())
          .filter(Number.isFinite);
        setMarketCoins(marketsResult.data);
        setMarketGlobal(globalResult.data.data || null);
        setMarketUpdatedAt(
          updateTimes.length ? new Date(Math.min(...updateTimes)) : null,
        );
        setMarketStale(
          marketsResult.stale === true || globalResult.stale === true,
        );
        setMarketError(marketsResult.error || globalResult.error || "");
      } catch (error) {
        if (!active || error?.name === "AbortError") return;
        console.error("Crypto market overview fetch error:", error);
        setMarketStale(true);
        setMarketError(
          error?.message || "Public crypto market data could not be loaded.",
        );
      } finally {
        if (active) setMarketLoading(false);
      }
    };

    void fetchMarketOverview();
    const interval = globalThis.setInterval(fetchMarketOverview, 60_000);
    return () => {
      active = false;
      controller.abort();
      globalThis.clearInterval(interval);
    };
  }, [displayCurrency, marketRefreshKey, user?.id]);

  useEffect(() => {
    if (!user?.id || activeTab !== "markets") return undefined;
    const controller = new AbortController();
    let active = true;

    const fetchMarketNews = async () => {
      setMarketNewsLoading(true);
      setMarketNewsError("");
      try {
        const response = await fetch("/api/market-news", {
          cache: "no-store",
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok || !Array.isArray(result?.data)) {
          throw new Error(
            result?.error || "Cryptocurrency news could not be loaded.",
          );
        }
        if (!active || currentUserIdRef.current !== user.id) return;
        setMarketNews(result.data);
        setMarketNewsUpdatedAt(
          result.updatedAt ? new Date(result.updatedAt) : null,
        );
        setMarketNewsStale(result.stale === true);
        setMarketNewsError(
          result.failedSources?.length
            ? `Some news sources are unavailable: ${result.failedSources.join(", ")}.`
            : "",
        );
      } catch (error) {
        if (!active || error?.name === "AbortError") return;
        console.error("Market news fetch error:", error);
        setMarketNewsStale(true);
        setMarketNewsError(
          error?.message || "Cryptocurrency news could not be loaded.",
        );
      } finally {
        if (active) setMarketNewsLoading(false);
      }
    };

    void fetchMarketNews();
    const interval = globalThis.setInterval(fetchMarketNews, 5 * 60_000);
    return () => {
      active = false;
      controller.abort();
      globalThis.clearInterval(interval);
    };
  }, [activeTab, marketNewsRefreshKey, user?.id]);

  useEffect(() => {
    if (!user?.id || activeTab !== "portfolio") return undefined;
    const controller = new AbortController();
    let active = true;

    const loadPortfolioAccounting = async () => {
      setPortfolioLoading(true);
      setPortfolioError("");
      try {
        const {
          data: { session },
          error: sessionError,
        } = await requireSupabaseClient().auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) {
          throw new Error("Sign in to load portfolio accounting.");
        }
        const response = await fetch("/api/portfolio", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${session.access_token}` },
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok || !result?.data) {
          throw new Error(
            result?.error || "Portfolio accounting could not be loaded.",
          );
        }
        if (!active || currentUserIdRef.current !== user.id) return;
        setPortfolioData(result.data);
        setPortfolioStale(result.stale === true);
        setPortfolioUpdatedAt(
          result.providerUpdatedAt ? new Date(result.providerUpdatedAt) : null,
        );
        setPortfolioError("");
      } catch (error) {
        if (!active || error?.name === "AbortError") return;
        console.error("Portfolio accounting load error:", error);
        setPortfolioStale(true);
        setPortfolioError(
          error?.message || "Portfolio accounting could not be loaded.",
        );
      } finally {
        if (active) setPortfolioLoading(false);
      }
    };

    void loadPortfolioAccounting();
    const interval = globalThis.setInterval(
      loadPortfolioAccounting,
      60 * 60_000,
    );
    return () => {
      active = false;
      controller.abort();
      globalThis.clearInterval(interval);
    };
  }, [activeTab, portfolioRefreshKey, user?.id]);

  useEffect(() => {
    if (!user?.id) return undefined;

    let active = true;
    const loadSubscriptions = async () => {
      try {
        const { data, error } = await requireSupabaseClient()
          .from("market_alert_push_subscriptions")
          .select("id, endpoint")
          .eq("user_id", user.id);
        if (error) throw error;
        const registration = await navigator.serviceWorker?.getRegistration("/");
        const subscription = await registration?.pushManager.getSubscription();
        if (active && currentUserIdRef.current === user.id) {
          setPushSubscriptionCount(data?.length || 0);
          setPushThisDeviceEnabled(
            Boolean(subscription && data?.some(
              (item) => item.endpoint === subscription.endpoint,
            )),
          );
          setPushSubscriptionError("");
        }
      } catch (error) {
        if (!active || currentUserIdRef.current !== user.id) return;
        console.error("Push subscription load error:", error);
        setPushSubscriptionError(
          "Push alert settings are unavailable until the background-alert migration is applied.",
        );
      } finally {
        if (active) setPushSubscriptionLoading(false);
      }
    };

    void loadSubscriptions();
    return () => {
      active = false;
    };
  }, [user?.id]);

  useEffect(() => {
    const userId = user?.id;
    if (!userId) return undefined;
    let active = true;

    Promise.resolve()
      .then(() =>
        Promise.all([
          requireSupabaseClient()
            .from("pry_config")
            .select(
              "current_price, price_mode, lower_limit, upper_limit, paused, updated_at",
            )
            .eq("asset", "PRY")
            .maybeSingle(),
          requireSupabaseClient()
            .from("pry_price_history")
            .select("price, created_at")
            .order("created_at", { ascending: false })
            .limit(600),
        ]),
      )
      .then(([configResult, historyResult]) => {
        if (!active || currentUserIdRef.current !== userId) return;
        if (configResult.error) throw configResult.error;
        if (historyResult.error) throw historyResult.error;
        if (!configResult.data) {
          throw new Error("PRY market data is not configured.");
        }

        const history = (historyResult.data || [])
          .slice()
          .sort(
            (left, right) =>
              new Date(left.created_at).getTime() -
              new Date(right.created_at).getTime(),
          );
        const currentPrice = Number(configResult.data.current_price);
        const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
        const oldestDailyPrice = history.find(
          (entry) => new Date(entry.created_at).getTime() >= oneDayAgo,
        );
        const dailyChange = oldestDailyPrice
          ? ((currentPrice - Number(oldestDailyPrice.price)) /
              Number(oldestDailyPrice.price)) *
            100
          : null;
        setPryPublicConfig(configResult.data);
        setPryPriceHistory(history);
        setPryPublicError("");
        setCryptoPrices((current) => ({
          ...current,
          pry: {
            USD: {
              price: currentPrice,
              change: Number.isFinite(dailyChange) ? dailyChange : null,
            },
          },
        }));
      })
      .catch((error) => {
        if (!active || currentUserIdRef.current !== userId) return;
        console.error("PRY market data load error:", error);
        setPryPublicError(
          error?.message || "PRY market data could not be loaded.",
        );
      });

    const interval = globalThis.setInterval(
      () => setPryRefreshKey((key) => key + 1),
      PRICE_REFRESH_INTERVAL_MS,
    );
    return () => {
      active = false;
      globalThis.clearInterval(interval);
    };
  }, [marketRefreshKey, pryRefreshKey, user?.id]);

  useEffect(() => {
    if (!initialMarketCoinId || !user?.id) return undefined;
    let active = true;
    const timeout = globalThis.setTimeout(() => {
      if (!active) return;
      const coin = [...marketCoins].find(
        (item) => item.id === initialMarketCoinId,
      ) || (
        initialMarketCoinId === "pry" && pryPublicConfig
          ? {
              id: "pry",
              symbol: "pry",
              name: "CoinMaster PRY",
              current_price: Number(pryPublicConfig.current_price),
              market_cap: null,
              market_cap_rank: null,
              total_volume: null,
              price_change_percentage_24h:
                cryptoPricesRef.current.pry?.USD?.change ?? null,
            }
          : null
      );
      if (!coin || selectedMarketCoin?.id === coin.id) return;
      setActiveTab("markets");
      setSelectedMarketCoin(coin);
      setMarketChartLoading(true);
      setMarketChartError("");
    }, 0);

    return () => {
      active = false;
      globalThis.clearTimeout(timeout);
    };
  }, [
    initialMarketCoinId,
    marketCoins,
    pryPublicConfig,
    selectedMarketCoin?.id,
    user?.id,
  ]);

  useEffect(() => {
    const coinId = selectedMarketCoin?.id;
    const userId = user?.id;
    if (!coinId || !userId) return undefined;

    const controller = new AbortController();
    let active = true;

    const fetchChart = async () => {
      try {
        if (coinId === "pry") {
          const timeframe = MARKET_CHART_TIMEFRAMES.find(
            (item) => item.value === marketChartTimeframe,
          ) || MARKET_CHART_TIMEFRAMES[2];
          const endAt = Date.now();
          const prices = pryPriceHistory
            .filter(
              (entry) =>
                new Date(entry.created_at).getTime() >=
                endAt - timeframe.lookbackMs,
            )
            .map((entry) => [
              new Date(entry.created_at).getTime(),
              Number(entry.price),
            ])
            .filter(
              ([timestamp, price]) =>
                Number.isFinite(timestamp) &&
                Number.isFinite(price) &&
                price > 0,
            );
          if (active && currentUserIdRef.current === userId) {
            setMarketChart(prices);
            setMarketChartUpdatedAt(
              pryPublicConfig?.updated_at
                ? new Date(pryPublicConfig.updated_at)
                : null,
            );
            setMarketChartStale(
              Boolean(
                pryPublicConfig &&
                  !pryPublicConfig.paused &&
                  pryPublicConfig.price_mode !== "Still" &&
                  Date.now() -
                    new Date(pryPublicConfig.updated_at).getTime() >
                    5 * 60_000,
              ),
            );
          }
          return;
        }

        const response = await fetch(
          `${MARKET_DATA_API_URL}?${new URLSearchParams({
            type: "chart",
            coin: coinId,
            currency: displayCurrency.toLowerCase(),
            days:
              MARKET_CHART_TIMEFRAMES.find(
                (item) => item.value === marketChartTimeframe,
              )?.days || "1",
          })}`,
          { cache: "no-store", signal: controller.signal },
        );
        const result = await response.json();
        if (!response.ok || !Array.isArray(result?.data?.prices)) {
          throw new Error(
            result?.error || "Coin price history could not be loaded.",
          );
        }
        if (
          active &&
          currentUserIdRef.current === userId &&
          Array.isArray(result.data.prices)
        ) {
          setMarketChart(result.data.prices);
          setMarketChartUpdatedAt(
            result.providerUpdatedAt
              ? new Date(result.providerUpdatedAt)
              : result.updatedAt
                ? new Date(result.updatedAt)
                : null,
          );
          setMarketChartStale(result.stale === true);
        }
      } catch (error) {
        if (!active || error?.name === "AbortError") return;
        console.error("Coin chart fetch error:", error);
        setMarketChartStale(true);
        setMarketChartError(
          error?.message || "Coin price history could not be loaded.",
        );
      } finally {
        if (active) setMarketChartLoading(false);
      }
    };

    void fetchChart();
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    selectedMarketCoin?.id,
    displayCurrency,
    marketChartTimeframe,
    pryPriceHistory,
    pryPublicConfig,
    user?.id,
  ]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const parsedAmount = Number(converterAmount);
    const invalidRequest =
      !user?.id ||
      !Number.isFinite(parsedAmount) ||
      parsedAmount <= 0 ||
      converterFromAsset === converterToAsset;

    const timeout = globalThis.setTimeout(async () => {
      if (!active) return;
      if (invalidRequest) {
        setConverterQuote(null);
        setConverterQuoteError("");
        setConverterConfirmationOpen(false);
        setConverterQuoteLoading(false);
        return;
      }

      setConverterQuote(null);
      setConverterQuoteError("");
      setConverterConfirmationOpen(false);
      setConverterQuoteLoading(true);
      try {
        const {
          data: { session },
          error: sessionError,
        } = await requireSupabaseClient().auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) {
          throw new Error("Sign in to get a live conversion quote.");
        }

        const params = new URLSearchParams({
          from: converterFromAsset,
          to: converterToAsset,
          amount: String(parsedAmount),
        });
        const response = await fetch(`/api/converter?${params}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${session.access_token}` },
          signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result?.error || "A live conversion quote is unavailable.");
        }
        if (active && currentUserIdRef.current === user.id) {
          setConverterQuote(result);
        }
      } catch (error) {
        if (!active || error?.name === "AbortError") return;
        console.error("Converter quote error:", error);
        setConverterQuoteError(
          error?.message || "A live conversion quote is unavailable.",
        );
      } finally {
        if (active) setConverterQuoteLoading(false);
      }
    }, invalidRequest ? 0 : 250);

    return () => {
      active = false;
      globalThis.clearTimeout(timeout);
      controller.abort();
    };
  }, [
    converterAmount,
    converterFromAsset,
    converterQuoteRefreshKey,
    converterToAsset,
    user?.id,
  ]);

  useEffect(() => {
    const userId = user?.id;
    if (!userId) return undefined;

    const requestId = ++watchlistLoadRequestRef.current;
    let active = true;

    loadWatchlistPreferencesFromSupabase(userId)
      .then((preferences) => {
        if (
          !active ||
          requestId !== watchlistLoadRequestRef.current ||
          currentUserIdRef.current !== userId
        )
          return;

        watchlistSymbolsRef.current = preferences.watchlist;
        priceAlertsRef.current = preferences.alerts;
        watchlistOwnerRef.current = userId;
        setWatchlistSymbols(preferences.watchlist);
        setPriceAlerts(preferences.alerts);
        setWatchlistOwnerId(userId);
        setWatchlistError("");
        setWatchlistUsingBrowserFallback(false);
      })
      .catch((err) => {
        if (
          !active ||
          requestId !== watchlistLoadRequestRef.current ||
          currentUserIdRef.current !== userId
        )
          return;

        console.error("Watchlist preferences load error:", err);
        let browserPreferences = null;
        try {
          browserPreferences = loadLegacyWatchlistPreferences(userId);
        } catch (browserError) {
          console.error(
            "Browser watchlist preferences read error:",
            browserError,
          );
        }

        if (browserPreferences) {
          watchlistSymbolsRef.current = browserPreferences.watchlist;
          priceAlertsRef.current = browserPreferences.alerts;
          setWatchlistSymbols(browserPreferences.watchlist);
          setPriceAlerts(browserPreferences.alerts);
          setWatchlistUsingBrowserFallback(true);
        }
        setWatchlistError(
          getWatchlistLoadErrorMessage(err, Boolean(browserPreferences)),
        );
      })
      .finally(() => {
        if (
          active &&
          requestId === watchlistLoadRequestRef.current &&
          currentUserIdRef.current === userId
        ) {
          setWatchlistLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [user?.id, watchlistRetryKey]);

  useEffect(() => {
    if (!user?.id || activeTab !== "market-alerts") return undefined;
    let active = true;
    const refreshAlertStatus = async () => {
      if (watchlistSavingRef.current || pendingWatchlistSaveRef.current) return;
      try {
        const preferences = await loadWatchlistPreferencesFromSupabase(user.id);
        if (
          !active ||
          currentUserIdRef.current !== user.id ||
          watchlistOwnerRef.current !== user.id
        ) return;
        watchlistSymbolsRef.current = preferences.watchlist;
        priceAlertsRef.current = preferences.alerts;
        setWatchlistSymbols(preferences.watchlist);
        setPriceAlerts(preferences.alerts);
      } catch (error) {
        if (!active || currentUserIdRef.current !== user.id) return;
        console.error("Background alert status refresh error:", error);
        setWatchlistError(
          "Triggered alert status could not be refreshed. Retry loading your alerts.",
        );
      }
    };

    void refreshAlertStatus();
    const interval = globalThis.setInterval(refreshAlertStatus, 30_000);
    return () => {
      active = false;
      globalThis.clearInterval(interval);
    };
  }, [activeTab, user?.id]);

  const applySessionUser = useCallback((nextUser, fromAuthEvent = false) => {
    const nextUserId = nextUser?.id || null;
    const accountChanged = currentUserIdRef.current !== nextUserId;

    currentUserIdRef.current = nextUserId;
    setUser(nextUser);

    if (accountChanged) {
      transactionPageRequestVersionRef.current += 1;
      setAdminCreditRecipient(null);
      setAdminCreditConfirmed(false);
      setAdminCreditMessage("");
      setAdminCreditIdentifier("");
      setAdminCreditLookupBy("email");
      setAdminCreditAmount("");
      setWalletSubTab("deposit");

      if (nextUserId) {
        try {
          const savedTab = globalThis.localStorage.getItem(
            `${ACTIVE_TAB_STORAGE_KEY}.${nextUserId}`,
          );
          const restoredTab = LEGACY_APP_SECTION_IDS[savedTab] || savedTab;
          setActiveTab(
            APP_SECTION_IDS.includes(restoredTab) &&
              (restoredTab !== "backend" ||
                nextUser?.app_metadata?.admin === true ||
                nextUser?.app_metadata?.admin === "true")
              ? restoredTab
              : "dashboard",
          );
          setNavigationPreferenceError("");
        } catch (err) {
          console.error("App section preference read error:", err);
          setActiveTab("dashboard");
          setNavigationPreferenceError(
            "Your previous app section could not be restored.",
          );
        }
      } else {
        setActiveTab("dashboard");
        setNavigationPreferenceError("");
      }

      watchlistLoadRequestRef.current += 1;
      watchlistOwnerRef.current = null;
      watchlistSavingRef.current = false;
      watchlistSavingOwnerRef.current = null;
      pendingWatchlistSaveRef.current = null;
      setWatchlistSavePending(false);
      setWatchlistOwnerId(null);
      watchlistSymbolsRef.current = [];
      priceAlertsRef.current = [];
      setWatchlistSymbols([]);
      setPriceAlerts([]);
      setAlertAssetSymbol("BTC");
      setAlertCondition("above");
      setAlertThreshold("");
      setAlertSendPush(false);
      setWatchlistLoading(Boolean(nextUser));
      setWatchlistSaving(false);
      setWatchlistError("");
      setWatchlistUsingBrowserFallback(false);

      setTransactions([]);
      setTransactionTypeFilter("all");
      setTransactionsHaveMore(false);
      setTransactionCursor(null);
      setTransactionsLoadingMore(false);
      setTransactionsMoreError("");
      setExpandedTransactionId(null);
      setNotifications([]);
      setTransactionsError("");
      setNotificationsError("");
      setTransactionsLoading(Boolean(nextUser));
      setNotificationsLoading(Boolean(nextUser));
      setSupportRequests([]);
      setSupportRequestsError("");
      setSupportRequestsLoading(false);
      setSupportRequestsRetryKey(0);
      setSupportSubject("");
      setSupportCategory("account");
      setSupportMessage("");
      setSupportSuccess("");
      setSupportError("");
      setSupportSubmitting(false);
      setPortfolioData(null);
      setPortfolioLoading(false);
      setPortfolioError("");
      setPortfolioStale(false);
      setPortfolioUpdatedAt(null);
      setPortfolioBasisDrafts({});
      setPortfolioBasisMessage("");
      setPushSubscriptionCount(0);
      setPushThisDeviceEnabled(false);
      setPushSubscriptionLoading(Boolean(nextUser));
      setPushSubscriptionError("");
      setDepositSubmitting(false);
      setDepositFeePercent(null);
      setDepositFeeLoading(Boolean(nextUser));
      setDepositFeeError("");
      setAdminDepositFeeDraft("");
      setAdminDepositFeeSaving(false);
      setWithdrawNetwork("");
      setWithdrawSubmitting(false);
      setWithdrawStopped(false);
      setBackendRequests([]);
      setBackendHistory([]);
      setBackendOverview(null);
      setBackendError("");
      setBackendActionMessage("");
      setDeviceActivityDevices([]);
      setDeviceActivityTotal(0);
      setDeviceActivityHasMore(false);
      setDeviceActivityError("");
      setExpandedDeviceActivityId(null);
      setDeviceActivityVisits([]);
      setDeviceActivityVisitsTotal(0);
      setDeviceActivityVisitsHasMore(false);
      setDeviceActivityVisitsError("");
      setBackendSection("overview");
      setBackendStatusFilter("all");
      setBackendSearch("");
      setWalletBalances([]);
      setWalletError("");
      setWalletLoading(Boolean(nextUser));
      setPriceCurrencyCodes([]);
      setPriceError("");
      setSubscriptionStatus(null);
      setSubscriptionLoading(Boolean(nextUser));
      setSubscriptionError("");
      setSubscriptionActionMessage("");
      setSubscriptionCheckoutPlan(null);
      setSubscriptionPaymentOptions([]);
      setSubscriptionPaymentOptionsLoading(false);
      setSubscriptionPaymentOptionsError("");
      setSubscriptionPaymentAsset("");
      setSubscriptionPaymentNetwork("");
      setBotStatus(null);
      setBotConfigDraft({});
      setBotLoading(Boolean(nextUser));
      setBotError("");
      setBotMessage("");
      setAdminSubscriptionRequests([]);
      setAdminReserveBalance(null);
      setAdminSubscriptionError("");
      setAdminSubscriptionMessage("");
      setAdminSubscriptionReason("");
      setAdminReserveAmount("");
      setAdminReserveReason("");
      setAdminSubscriptionLoading(
        Boolean(
          nextUser &&
            (nextUser.app_metadata?.admin === true ||
              nextUser.app_metadata?.admin === "true"),
        ),
      );
      setAdminSubscriptionBusyId(null);
      setAdminReserveSubmitting(false);
      subscriptionRequestActionIdsRef.current.clear();
      subscriptionReviewActionIdsRef.current.clear();
      setLandingPreferenceError("");
    }

    if (nextUser) {
      setOnboardingStage("app");
    } else if (fromAuthEvent && accountChanged) {
      setOnboardingStage("auth");
    }
  }, []);

  useEffect(() => {
    if (!user?.id) return undefined;

    let active = true;
    const userId = user.id;

    const loadStatus = async () => {
      try {
        const { data, error } = await requireSupabaseClient().rpc(
          "get_my_subscription_status",
        );
        if (error) throw error;
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          throw new Error("The subscription status response was invalid.");
        }
        if (active && currentUserIdRef.current === userId) {
          setSubscriptionStatus(data);
          setSubscriptionError("");
        }
      } catch (error) {
        if (!active) return;
        console.error("Subscription status load error:", error);
        setSubscriptionError(
          formatSupabaseError(
            error,
            "Could not load subscription and trading account status.",
          ),
        );
      } finally {
        if (active && currentUserIdRef.current === userId) {
          setSubscriptionLoading(false);
        }
      }
    };

    void loadStatus();
    return () => {
      active = false;
    };
  }, [subscriptionRefreshKey, user?.id]);

  useEffect(() => {
    if (!user?.id || !subscriptionCheckoutPlan) return undefined;

    let active = true;
    const userId = user.id;
    setSubscriptionPaymentOptions([]);
    setSubscriptionPaymentOptionsLoading(true);
    setSubscriptionPaymentOptionsError("");

    const loadPaymentOptions = async () => {
      try {
        const client = requireSupabaseClient();
        const paymentPairs = Object.entries(SUPPORTED_ASSET_NETWORKS).flatMap(
          ([asset, networks]) =>
            networks.map((network) => ({ asset, network })),
        );
        const references = await Promise.all(
          paymentPairs.map(async ({ asset, network }) => {
            const { data, error } = await client.rpc(
              "get_internal_deposit_reference",
              { p_asset: asset, p_network: network },
            );
            if (
              error?.message?.includes(
                "No internal deposit reference is configured for this asset and network.",
              )
            ) {
              return null;
            }
            if (error) throw error;
            if (
              data?.asset !== asset ||
              data?.network !== network ||
              typeof data?.address !== "string" ||
              !data.address.length
            ) {
              throw new Error("The deposit wallet response was invalid.");
            }
            return data;
          }),
        );
        const wallets = getConfiguredDepositWallets(
          references.filter(Boolean),
        );
        if (!wallets.length) {
          if (active && currentUserIdRef.current === userId) {
            setSubscriptionPaymentOptionsError(
              "No configured cryptocurrency wallets are available.",
            );
          }
          return;
        }

        if (active && currentUserIdRef.current === userId) {
          setSubscriptionPaymentOptions(wallets);
          setSubscriptionPaymentAsset(wallets[0].asset);
          setSubscriptionPaymentNetwork(wallets[0].network);
        }
      } catch (error) {
        if (!active) return;
        console.error("Subscription wallet load error:", error);
        setSubscriptionPaymentOptionsError(
          "Could not load configured cryptocurrency wallets. Please try again.",
        );
      } finally {
        if (active && currentUserIdRef.current === userId) {
          setSubscriptionPaymentOptionsLoading(false);
        }
      }
    };

    void loadPaymentOptions();
    return () => {
      active = false;
    };
  }, [subscriptionCheckoutPlan, user?.id]);

  useEffect(() => {
    if (!user?.id) return undefined;

    let active = true;
    const userId = user.id;

    const loadBotStatus = async () => {
      try {
        const { data, error } = await requireSupabaseClient().rpc(
          "get_my_bot_status",
        );
        if (error) throw error;
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          throw new Error("The bot status response was invalid.");
        }
        if (active && currentUserIdRef.current === userId) {
          setBotStatus(data);
          setBotError("");
        }
      } catch (error) {
        if (!active) return;
        console.error("Bot status load error:", error);
        setBotError(
          formatSupabaseError(error, "Could not load the automated bot."),
        );
      } finally {
        if (active && currentUserIdRef.current === userId) {
          setBotLoading(false);
        }
      }
    };

    void loadBotStatus();
    return () => {
      active = false;
    };
  }, [botRefreshKey, user?.id]);

  useEffect(() => {
    if (!user?.id || !isAdmin) return undefined;

    let active = true;
    const userId = user.id;

    const loadAdminRequests = async () => {
      try {
        const { data, error } = await requireSupabaseClient().rpc(
          "get_admin_subscription_requests",
        );
        if (error) throw error;
        if (
          !data ||
          typeof data !== "object" ||
          Array.isArray(data) ||
          !Array.isArray(data.requests) ||
          !Number.isFinite(Number(data.reserve_balance))
        ) {
          throw new Error("The subscription administration response was invalid.");
        }
        if (active && currentUserIdRef.current === userId) {
          setAdminSubscriptionRequests(data.requests);
          setAdminReserveBalance(Number(data.reserve_balance));
          setAdminSubscriptionError("");
        }
      } catch (error) {
        if (!active) return;
        console.error("Admin subscription load error:", error);
        setAdminSubscriptionError(
          formatSupabaseError(
            error,
            "Could not load subscription administration data.",
          ),
        );
      } finally {
        if (active && currentUserIdRef.current === userId) {
          setAdminSubscriptionLoading(false);
        }
      }
    };

    void loadAdminRequests();
    return () => {
      active = false;
    };
  }, [adminSubscriptionRefreshKey, isAdmin, user?.id]);

  const restoreAuthSession = useCallback(async () => {
    const eventVersion = authEventVersionRef.current;

    try {
      const {
        data: { session },
        error,
      } = await requireSupabaseClient().auth.getSession();

      if (error) throw error;

      if (
        authMountedRef.current &&
        eventVersion === authEventVersionRef.current
      ) {
        applySessionUser(session?.user || null);
      }
    } catch (err) {
      if (
        !authMountedRef.current ||
        eventVersion !== authEventVersionRef.current
      )
        return;

      console.error("Auth session restoration error:", err);
      setAuthSessionError(
        supabase
          ? "Your session could not be restored. Please try again."
          : "Authentication is unavailable because the Supabase connection is not configured.",
      );
    } finally {
      if (
        authMountedRef.current &&
        eventVersion === authEventVersionRef.current
      ) {
        setUserLoading(false);
      }
    }
  }, [applySessionUser]);

  const restorePasswordRecoveryMode = useCallback(
    async (session, eventVersion) => {
      if (!session?.user?.id || !session.access_token) return;

      let storedState;
      try {
        storedState = globalThis.sessionStorage.getItem(
          PASSWORD_RECOVERY_STATE_STORAGE_KEY,
        );
      } catch (err) {
        console.error("Password recovery state read error:", err);
        return;
      }

      const recoveryState = parsePasswordRecoveryState(
        storedState,
        session.user.id,
      );
      if (!recoveryState) {
        if (storedState) {
          try {
            globalThis.sessionStorage.removeItem(
              PASSWORD_RECOVERY_STATE_STORAGE_KEY,
            );
          } catch (err) {
            console.error("Password recovery state cleanup error:", err);
          }
        }
        return;
      }

      try {
        const { data, error } = await requireSupabaseClient().auth.getUser(
          session.access_token,
        );
        if (error) throw error;

        if (
          !authMountedRef.current ||
          eventVersion !== authEventVersionRef.current ||
          currentUserIdRef.current !== recoveryState.userId ||
          data.user?.id !== recoveryState.userId
        ) {
          return;
        }

        setRecoverySessionValid(true);
        setAuthMode("reset");
        setOnboardingStage("auth");
        setAuthError("");
        setAuthSuccess("");
        setCanResendConfirmation(false);
      } catch (err) {
        if (
          !authMountedRef.current ||
          eventVersion !== authEventVersionRef.current
        ) {
          return;
        }
        console.error("Password recovery session validation error:", err);
        setRecoverySessionValid(false);
        setAuthMode("recovery");
        setOnboardingStage("auth");
        setAuthError(
          "This password reset link could not be verified. Request a new link and try again.",
        );
        try {
          globalThis.sessionStorage.removeItem(
            PASSWORD_RECOVERY_STATE_STORAGE_KEY,
          );
        } catch (storageError) {
          console.error("Password recovery state cleanup error:", storageError);
        }
      }
    },
    [],
  );

  // Subscribe before restoring so an auth event cannot be overwritten by a
  // stale session read.
  useEffect(() => {
    let active = true;
    authMountedRef.current = true;

    if (!supabase) {
      queueMicrotask(() => {
        if (active && authMountedRef.current) restoreAuthSession();
      });
      return () => {
        active = false;
        authMountedRef.current = false;
      };
    }

    const { data: authListener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        authEventVersionRef.current += 1;
        const eventVersion = authEventVersionRef.current;
        if (event === "PASSWORD_RECOVERY") {
          const recoveryState = createPasswordRecoveryState(
            session?.user?.id,
            session?.expires_at,
          );
          if (recoveryState) {
            try {
              globalThis.sessionStorage.setItem(
                PASSWORD_RECOVERY_STATE_STORAGE_KEY,
                JSON.stringify(recoveryState),
              );
              setRecoverySessionValid(true);
              setAuthMode("reset");
              setOnboardingStage("auth");
              setAuthError("");
              setAuthSuccess("");
              setCanResendConfirmation(false);
              setAuthPassword("");
              setAuthPasswordConfirmation("");
            } catch (err) {
              console.error("Password recovery state save error:", err);
              setRecoverySessionValid(true);
              setAuthMode("reset");
              setOnboardingStage("auth");
              setAuthError(
                "Keep this page open while updating your password because recovery could not be preserved across a refresh.",
              );
            }
          } else {
            setRecoverySessionValid(false);
            setAuthMode("recovery");
            setOnboardingStage("auth");
            setAuthError(
              "This password reset link could not be verified. Request a new link and try again.",
            );
          }
        } else if (
          ["INITIAL_SESSION", "SIGNED_IN", "TOKEN_REFRESHED"].includes(event) &&
          session
        ) {
          if (event === "SIGNED_IN") {
            setRecoverySessionValid(false);
            setAuthMode("login");
          }
          queueMicrotask(() =>
            restorePasswordRecoveryMode(session, eventVersion),
          );
        } else if (event === "SIGNED_OUT") {
          setRecoverySessionValid(false);
          setAuthMode("login");
          try {
            globalThis.sessionStorage.removeItem(
              PASSWORD_RECOVERY_STATE_STORAGE_KEY,
            );
          } catch (err) {
            console.error("Password recovery state cleanup error:", err);
          }
        }
        applySessionUser(session?.user || null, true);
        setAuthSessionError("");
        setUserLoading(false);
      },
    );

    queueMicrotask(() => {
      if (active && authMountedRef.current) restoreAuthSession();
    });

    return () => {
      active = false;
      authMountedRef.current = false;
      authListener?.subscription?.unsubscribe();
    };
  }, [applySessionUser, restoreAuthSession, restorePasswordRecoveryMode]);

  // Fetch activity for the current account and discard results after account
  // changes or unmount.
  const accountUserId = user?.id;

  useEffect(() => {
    let active = true;
    if (!accountUserId) {
      return () => {
        active = false;
      };
    }

    Promise.resolve()
      .then(() =>
        requireSupabaseClient().rpc("get_deposit_fee_config"),
      )
      .then(({ data, error }) => {
        if (error) throw error;
        if (!data || !Object.hasOwn(data, "fee_percent")) {
          throw new Error("The deposit fee configuration response is invalid.");
        }
        const rate =
          data.fee_percent === null ? null : Number(data.fee_percent);
        if (
          rate !== null &&
          (!Number.isFinite(rate) || rate < 0 || rate >= 100)
        ) {
          throw new Error("The configured deposit fee is invalid.");
        }
        if (!active || currentUserIdRef.current !== accountUserId) return;
        setDepositFeePercent(rate);
        setAdminDepositFeeDraft(rate === null ? "" : String(rate));
        setDepositFeeError("");
      })
      .catch((error) => {
        if (!active || currentUserIdRef.current !== accountUserId) return;
        console.error(
          "Deposit fee configuration fetch error:",
          formatSupabaseError(error, "Could not load deposit fee configuration"),
        );
        setDepositFeePercent(null);
        setDepositFeeError(
          "Could not load the deposit fee configuration. Deposits are unavailable until it can be verified.",
        );
      })
      .finally(() => {
        if (active && currentUserIdRef.current === accountUserId) {
          setDepositFeeLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [accountUserId]);

  useEffect(() => {
    let active = true;

    if (!accountUserId) {
      return () => {
        active = false;
      };
    }

    const requestVersion = ++transactionPageRequestVersionRef.current;
    Promise.resolve()
      .then(() => {
        if (
          !active ||
          currentUserIdRef.current !== accountUserId ||
          transactionPageRequestVersionRef.current !== requestVersion
        )
          return null;
        setTransactionsLoading(true);
        setTransactions([]);
        setTransactionsHaveMore(false);
        setTransactionCursor(null);
        setTransactionsError("");
        setTransactionsMoreError("");
        setExpandedTransactionId(null);
        return loadAccountActivity(accountUserId, transactionTypeFilter);
      })
      .then((activity) => {
        if (!activity) return;
        const { transactionsResult, notificationsResult } = activity;
        if (
          !active ||
          currentUserIdRef.current !== accountUserId ||
          transactionPageRequestVersionRef.current !== requestVersion
        )
          return;

        if (transactionsResult.error) {
          console.error(
            "Transaction fetch error:",
            formatSupabaseError(
              transactionsResult.error,
              "Could not load transaction history",
            ),
          );
          setTransactionsError("Could not load transaction history.");
          setTransactions([]);
          setTransactionsHaveMore(false);
          setTransactionCursor(null);
        } else {
          const activityTransactions = transactionsResult.data || [];
          setTransactions(activityTransactions);
          if (
            activityTransactions.some(
              (transaction) =>
                transaction.type === "deposit" &&
                transaction.status === "pending",
            )
          ) {
            setDepositPollingUserId(accountUserId);
          }
          setTransactionsHaveMore(transactionsResult.hasMore);
          setTransactionCursor(transactionsResult.nextCursor);
          setTransactionsError("");
          setTransactionsMoreError("");
        }

        if (notificationsResult.error) {
          console.error(
            "Notification fetch error:",
            formatSupabaseError(
              notificationsResult.error,
              "Could not load notifications",
            ),
          );
          setNotificationsError("Could not load notifications.");
          setNotifications([]);
        } else {
          setNotifications(notificationsResult.data || []);
        }
      })
      .catch((err) => {
        if (
          !active ||
          currentUserIdRef.current !== accountUserId ||
          transactionPageRequestVersionRef.current !== requestVersion
        )
          return;
        console.error("Account activity fetch error:", err);
        setTransactionsError("Could not load transaction history.");
        setNotificationsError("Could not load notifications.");
        setTransactions([]);
        setNotifications([]);
        setTransactionsHaveMore(false);
        setTransactionCursor(null);
      })
      .finally(() => {
        if (
          active &&
          currentUserIdRef.current === accountUserId &&
          transactionPageRequestVersionRef.current === requestVersion
        ) {
          setTransactionsLoading(false);
          setNotificationsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [accountUserId, transactionTypeFilter]);

  useEffect(() => {
    if (!accountUserId || depositPollingUserId !== accountUserId) {
      return undefined;
    }

    let active = true;
    let polling = false;
    const pollDepositStatus = async () => {
      if (polling) return;
      polling = true;
      const requestVersion = ++transactionPageRequestVersionRef.current;
      try {
        const [activityResult, pendingDepositsResult, balanceResult] =
          await Promise.allSettled([
            loadAccountActivity(accountUserId, transactionTypeFilter),
            loadTransactionPage(accountUserId, null, "deposit"),
            loadWalletBalances(accountUserId),
          ]);
        if (
          !active ||
          currentUserIdRef.current !== accountUserId ||
          transactionPageRequestVersionRef.current !== requestVersion
        ) {
          return;
        }

        if (activityResult.status === "rejected") {
          console.error("Deposit status refresh error:", activityResult.reason);
          setTransactionsError("Could not load transaction history.");
        } else if (activityResult.value.transactionsResult.error) {
          console.error(
            "Deposit status refresh error:",
            activityResult.value.transactionsResult.error,
          );
          setTransactionsError("Could not load transaction history.");
        } else {
          const currentTransactions =
            activityResult.value.transactionsResult.data || [];
          setTransactions(currentTransactions);
          setTransactionsHaveMore(
            activityResult.value.transactionsResult.hasMore,
          );
          setTransactionCursor(
            activityResult.value.transactionsResult.nextCursor,
          );
          setTransactionsError("");
        }

        if (
          pendingDepositsResult.status === "rejected" ||
          pendingDepositsResult.value.error
        ) {
          console.error(
            "Pending deposit refresh error:",
            pendingDepositsResult.status === "rejected"
              ? pendingDepositsResult.reason
              : pendingDepositsResult.value.error,
          );
          setTransactionsError("Could not load transaction history.");
        } else if (
          !(pendingDepositsResult.value.data || []).some(
            (transaction) => transaction.status === "pending",
          )
        ) {
          setDepositPollingUserId(null);
        }

        if (
          activityResult.status === "fulfilled" &&
          activityResult.value.notificationsResult.error
        ) {
          console.error(
            "Deposit notification refresh error:",
            activityResult.value.notificationsResult.error,
          );
          setNotificationsError("Could not load notifications.");
        } else if (activityResult.status === "fulfilled") {
          setNotifications(
            activityResult.value.notificationsResult.data || [],
          );
          setNotificationsError("");
        }

        if (balanceResult.status === "rejected") {
          console.error(
            "Deposit balance refresh error:",
            balanceResult.reason,
          );
          setWalletError(
            "Could not load your balances. Check the connection and wallet database setup, then retry.",
          );
        } else {
          setWalletBalances(balanceResult.value);
          setWalletError("");
        }
      } catch (error) {
        if (!active || currentUserIdRef.current !== accountUserId) return;
        console.error("Deposit status refresh error:", error);
        setTransactionsError("Could not load transaction history.");
      } finally {
        polling = false;
      }
    };

    const intervalId = globalThis.setInterval(pollDepositStatus, 15_000);
    return () => {
      active = false;
      globalThis.clearInterval(intervalId);
    };
  }, [accountUserId, depositPollingUserId, transactionTypeFilter]);

  useEffect(() => {
    let active = true;
    if (!accountUserId || activeTab !== "support") return undefined;

    Promise.resolve()
      .then(() => {
        if (!active || currentUserIdRef.current !== accountUserId) return null;
        setSupportRequestsLoading(true);
        setSupportRequestsError("");
        return requireSupabaseClient()
          .from("support_requests")
          .select("id, subject, category, message, status, created_at")
          .eq("user_id", accountUserId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false });
      })
      .then((result) => {
        if (!active || currentUserIdRef.current !== accountUserId) return;
        if (!result) return;
        const { data, error } = result;
        if (error) {
          console.error("Support requests fetch error:", error);
          setSupportRequestsError("Could not load support requests.");
          return;
        }
        setSupportRequests(data || []);
      })
      .catch((err) => {
        if (!active || currentUserIdRef.current !== accountUserId) return;
        console.error("Support requests fetch error:", err);
        setSupportRequestsError("Could not load support requests.");
      })
      .finally(() => {
        if (active && currentUserIdRef.current === accountUserId) {
          setSupportRequestsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [accountUserId, activeTab, supportRequestsRetryKey]);

  useEffect(() => {
    let active = true;
    if (
      !accountUserId ||
      activeTab !== "backend" ||
      !isAdmin ||
      backendSection === "device-activity"
    ) {
      return undefined;
    }

    const requestVersion = ++backendRequestVersionRef.current;
    const isCurrent = () =>
      active &&
      currentUserIdRef.current === accountUserId &&
      backendRequestVersionRef.current === requestVersion;
    Promise.resolve()
      .then(() => {
        if (!isCurrent()) return null;
        setBackendLoading(true);
        setBackendError("");
        const client = requireSupabaseClient();
        const isRequestList = ["withdrawals", "deposits", "overview"].includes(
          backendSection,
        );
        const requestKind =
          backendSection === "withdrawals"
            ? "withdrawal"
            : backendSection === "deposits"
              ? "deposit"
              : backendRequestKind;
        const calls = [
          client.rpc("get_backend_overview"),
          isRequestList
            ? client.rpc("get_backend_requests_with_details", {
                p_request_kind:
                  backendSection === "overview" ? "all" : requestKind,
                p_status:
                  backendSection === "overview" ? "all" : backendStatusFilter,
                p_search: backendSection === "overview" ? "" : backendSearch,
                p_limit: backendSection === "overview" ? 10 : 100,
                p_offset: 0,
              })
            : Promise.resolve({ data: [], error: null }),
          backendSection === "history"
            ? client.rpc("get_backend_history", {
                p_request_kind: backendRequestKind,
                p_search: backendSearch,
                p_limit: 100,
              })
            : Promise.resolve({ data: [], error: null }),
        ];
        return Promise.all(calls);
      })
      .then((results) => {
        if (!results) return;
        const [overviewResult, requestsResult, historyResult] = results;
        if (!isCurrent()) return;
        const failed = [
          overviewResult.error,
          requestsResult.error,
          historyResult.error,
        ].filter(Boolean);
        if (failed.length) {
          console.error("Backend dashboard data load error:", failed);
          setBackendError(
            "Could not load Backend data. Check admin authorization and the financial workflow migration.",
          );
        } else {
          setBackendError("");
        }
        setBackendOverview(overviewResult.data || null);
        setBackendRequests(requestsResult.data || []);
        setBackendHasMore(
          ["withdrawals", "deposits", "overview"].includes(backendSection) &&
            backendSection !== "overview" &&
            (requestsResult.data || []).length === 100,
        );
        setBackendOffset((requestsResult.data || []).length);
        setBackendHistory(historyResult.data || []);
      })
      .catch((error) => {
        if (!isCurrent()) return;
        console.error("Backend dashboard data load error:", error);
        setBackendError(
          "Could not load Backend data. Check admin authorization and the financial workflow migration.",
        );
      })
      .finally(() => {
        if (isCurrent()) setBackendLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    accountUserId,
    activeTab,
    isAdmin,
    backendSection,
    backendRequestKind,
    backendStatusFilter,
    backendSearch,
    backendRefreshKey,
  ]);

  useEffect(() => {
    let active = true;
    if (
      !accountUserId ||
      activeTab !== "backend" ||
      backendSection !== "device-activity" ||
      !isAdmin
    ) {
      return undefined;
    }

    const requestVersion = ++deviceActivityRequestVersionRef.current;
    const isCurrent = () =>
      active &&
      currentUserIdRef.current === accountUserId &&
      deviceActivityRequestVersionRef.current === requestVersion;

    void Promise.resolve()
      .then(() => {
        if (!isCurrent()) return null;
        setDeviceActivityLoading(true);
        setDeviceActivityError("");
        return requireSupabaseClient().rpc("get_admin_device_activity", {
          p_limit: 25,
          p_offset: 0,
        });
      })
      .then((result) => {
        if (!result || !isCurrent()) return;
        const { data, error } = result;
        if (error) throw error;
        if (
          !Array.isArray(data?.devices) ||
          !Number.isInteger(data?.total_count) ||
          data.total_count < 0
        ) {
          throw new Error("The device activity response was invalid.");
        }
        setDeviceActivityDevices(data.devices);
        setDeviceActivityTotal(data.total_count);
        setDeviceActivityHasMore(data.devices.length < data.total_count);
        setExpandedDeviceActivityId(null);
        setDeviceActivityVisits([]);
        setDeviceActivityVisitsTotal(0);
        setDeviceActivityVisitsHasMore(false);
        setDeviceActivityVisitsError("");
      })
      .catch((error) => {
        if (!isCurrent()) return;
        console.error("Device activity load error:", error);
        setDeviceActivityError("Device activity could not be loaded.");
      })
      .finally(() => {
        if (isCurrent()) setDeviceActivityLoading(false);
      });

    return () => {
      active = false;
    };
  }, [
    accountUserId,
    activeTab,
    backendSection,
    isAdmin,
    backendRefreshKey,
  ]);

  useEffect(() => {
    let active = true;
    if (!accountUserId || activeTab !== "backend" || !isAdmin) {
      return () => {
        active = false;
      };
    }

    Promise.resolve()
      .then(() => {
        if (!active) return null;
        setPryConfigLoading(true);
        setPryConfigError("");
        return requireSupabaseClient()
          .from("pry_config")
          .select(
            "current_price, price_mode, lower_limit, upper_limit, movement_speed, volatility, paused",
          )
          .eq("asset", "PRY")
          .maybeSingle();
      })
      .then(({ data, error } = {}) => {
        if (!active || currentUserIdRef.current !== accountUserId) return;
        if (error) throw error;
        if (!data) {
          throw new Error("PRY configuration is unavailable. Apply the PRY migration first.");
        }
        setPryConfig({
          current_price: String(data.current_price),
          price_mode: data.price_mode,
          lower_limit: String(data.lower_limit),
          upper_limit: String(data.upper_limit),
          movement_speed: String(data.movement_speed),
          volatility: String(data.volatility),
          paused: data.paused === true,
        });
      })
      .catch((error) => {
        if (!active || currentUserIdRef.current !== accountUserId) return;
        console.error("PRY admin configuration load error:", error);
        setPryConfigError(
          error?.message || "Could not load PRY price settings.",
        );
      })
      .finally(() => {
        if (active && currentUserIdRef.current === accountUserId) {
          setPryConfigLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [accountUserId, activeTab, isAdmin, backendRefreshKey]);

  // Load only the current user's wallet balances.
  const fetchWalletBalances = useCallback(
    (isCurrent = () => true) => {
      if (!user) return;

      const requestedUserId = user.id;
      const requestIsCurrent = () =>
        currentUserIdRef.current === requestedUserId && isCurrent();

      if (requestIsCurrent()) {
        setWalletBalances([]);
        setWalletError("");
        setWalletLoading(true);
      }

      loadWalletBalances(requestedUserId)
        .then((balances) => {
          if (requestIsCurrent()) {
            setWalletBalances(balances);
            setWalletError("");
          }
        })
        .catch((err) => {
          if (requestIsCurrent()) {
            console.error("Wallet balance fetch error:", err);
            setWalletBalances([]);
            setWalletError(
              "Could not load your balances. Check the connection and wallet database setup, then retry.",
            );
          }
        })
        .finally(() => {
          if (requestIsCurrent()) setWalletLoading(false);
        });
    },
    [user],
  );

  useEffect(() => {
    let cancelled = false;

    fetchWalletBalances(() => !cancelled);

    return () => {
      cancelled = true;
    };
  }, [fetchWalletBalances]);

  const refreshAccountActivity = async () => {
    if (!user) return;

    const requestedUserId = user.id;
    const requestVersion = ++transactionPageRequestVersionRef.current;
    setTransactionsLoading(true);
    setTransactionsLoadingMore(false);
    setTransactionsMoreError("");
    setNotificationsLoading(true);

    try {
      const { transactionsResult, notificationsResult } =
        await loadAccountActivity(requestedUserId, transactionTypeFilter);
      if (
        currentUserIdRef.current !== requestedUserId ||
        transactionPageRequestVersionRef.current !== requestVersion
      )
        return;

      if (transactionsResult.error) {
        console.error(
          "Transaction refresh error:",
          formatSupabaseError(
            transactionsResult.error,
            "Could not load transaction history",
          ),
        );
        setTransactionsError("Could not load transaction history.");
        setTransactionsHaveMore(false);
        setTransactionCursor(null);
      } else {
        setTransactions(transactionsResult.data || []);
        setTransactionsHaveMore(transactionsResult.hasMore);
        setTransactionCursor(transactionsResult.nextCursor);
        setTransactionsError("");
        setTransactionsMoreError("");
        setExpandedTransactionId(null);
      }

      if (notificationsResult.error) {
        console.error(
          "Notification refresh error:",
          formatSupabaseError(
            notificationsResult.error,
            "Could not load notifications",
          ),
        );
        setNotificationsError("Could not load notifications.");
      } else {
        setNotifications(notificationsResult.data || []);
        setNotificationsError("");
      }
    } catch (err) {
      if (
        currentUserIdRef.current !== requestedUserId ||
        transactionPageRequestVersionRef.current !== requestVersion
      )
        return;
      console.error("Account activity refresh error:", err);
      setTransactionsError("Could not load transaction history.");
      setTransactionsHaveMore(false);
      setTransactionCursor(null);
      setNotificationsError("Could not load notifications.");
    } finally {
      if (
        currentUserIdRef.current === requestedUserId &&
        transactionPageRequestVersionRef.current === requestVersion
      ) {
        setTransactionsLoading(false);
        setNotificationsLoading(false);
      }
    }
  };

  const handleMarkNotificationRead = async (notificationId) => {
    if (!user?.id || !notificationId) return;
    try {
      const { error } = await requireSupabaseClient().rpc(
        "mark_notification_read",
        { p_notification_id: notificationId },
      );
      if (error) throw error;
      setNotifications((current) =>
        current.filter((notification) => notification.id !== notificationId),
      );
      setNotificationsError("");
    } catch (error) {
      console.error("Mark notification read error:", error);
      setNotificationsError("Could not update notification status.");
    }
  };

  const loadMoreTransactions = async () => {
    if (
      !user?.id ||
      transactionsLoading ||
      !transactionCursor ||
      !transactionsHaveMore ||
      transactionsLoadingMore
    ) {
      return;
    }

    const requestedUserId = user.id;
    const requestVersion = transactionPageRequestVersionRef.current;
    setTransactionsLoadingMore(true);
    setTransactionsMoreError("");
    try {
      const result = await loadTransactionPage(
        requestedUserId,
        transactionCursor,
        transactionTypeFilter,
      );
      if (
        currentUserIdRef.current !== requestedUserId ||
        transactionPageRequestVersionRef.current !== requestVersion
      )
        return;
      if (result.error) {
        console.error("Load more transactions error:", result.error);
        setTransactionsMoreError("Could not load more transactions.");
        return;
      }

      setTransactions((currentTransactions) => {
        const existingIds = new Set(
          currentTransactions.map((transaction) => transaction.id),
        );
        return [
          ...currentTransactions,
          ...(result.data || []).filter(
            (transaction) => !existingIds.has(transaction.id),
          ),
        ];
      });
      setTransactionsHaveMore(result.hasMore);
      setTransactionCursor(result.nextCursor);
    } catch (err) {
      if (
        currentUserIdRef.current !== requestedUserId ||
        transactionPageRequestVersionRef.current !== requestVersion
      )
        return;
      console.error("Load more transactions error:", err);
      setTransactionsMoreError("Could not load more transactions.");
    } finally {
      if (
        currentUserIdRef.current === requestedUserId &&
        transactionPageRequestVersionRef.current === requestVersion
      ) {
        setTransactionsLoadingMore(false);
      }
    }
  };

  const loadMoreBackendRequests = async () => {
    if (!isAdmin || backendLoading || !backendHasMore) return;
    const requestKind =
      backendSection === "withdrawals" ? "withdrawal" : "deposit";
    setBackendLoading(true);
    setBackendError("");
    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "get_backend_requests_with_details",
        {
          p_request_kind: requestKind,
          p_status: backendStatusFilter,
          p_search: backendSearch,
          p_limit: 100,
          p_offset: backendOffset,
        },
      );
      if (error) throw error;
      setBackendRequests((current) => [...current, ...(data || [])]);
      setBackendOffset((offset) => offset + (data || []).length);
      setBackendHasMore((data || []).length === 100);
    } catch (error) {
      console.error("Backend request pagination error:", error);
      setBackendError("Could not load more Backend requests.");
    } finally {
      setBackendLoading(false);
    }
  };

  const loadMoreDeviceActivity = async () => {
    if (
      !isAdmin ||
      !deviceActivityHasMore ||
      deviceActivityLoading ||
      deviceActivityLoadingMore
    ) {
      return;
    }

    const requestedUserId = user?.id;
    const requestVersion = ++deviceActivityRequestVersionRef.current;
    setDeviceActivityLoadingMore(true);
    setDeviceActivityError("");
    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "get_admin_device_activity",
        {
          p_limit: 25,
          p_offset: deviceActivityDevices.length,
        },
      );
      if (error) throw error;
      if (
        currentUserIdRef.current !== requestedUserId ||
        deviceActivityRequestVersionRef.current !== requestVersion
      ) {
        return;
      }
      if (
        !Array.isArray(data?.devices) ||
        !Number.isInteger(data?.total_count) ||
        data.total_count < 0
      ) {
        throw new Error("The device activity response was invalid.");
      }
      setDeviceActivityDevices((current) => [...current, ...data.devices]);
      setDeviceActivityTotal(data.total_count);
      setDeviceActivityHasMore(
        deviceActivityDevices.length + data.devices.length <
          data.total_count,
      );
    } catch (error) {
      if (
        currentUserIdRef.current !== requestedUserId ||
        deviceActivityRequestVersionRef.current !== requestVersion
      ) {
        return;
      }
      console.error("Device activity pagination error:", error);
      setDeviceActivityError("Device activity could not be loaded.");
    } finally {
      if (
        currentUserIdRef.current === requestedUserId &&
        deviceActivityRequestVersionRef.current === requestVersion
      ) {
        setDeviceActivityLoadingMore(false);
      }
    }
  };

  const toggleDeviceVisitHistory = async (deviceUuid) => {
    if (!isAdmin || !deviceUuid) return;
    if (expandedDeviceActivityId === deviceUuid) {
      deviceHistoryRequestVersionRef.current += 1;
      setExpandedDeviceActivityId(null);
      setDeviceActivityVisits([]);
      setDeviceActivityVisitsError("");
      return;
    }

    const requestedUserId = user?.id;
    const requestVersion = ++deviceHistoryRequestVersionRef.current;
    setExpandedDeviceActivityId(deviceUuid);
    setDeviceActivityVisits([]);
    setDeviceActivityVisitsTotal(0);
    setDeviceActivityVisitsHasMore(false);
    setDeviceActivityVisitsError("");
    setDeviceActivityVisitsLoading(true);
    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "get_admin_device_visit_history",
        {
          p_device_uuid: deviceUuid,
          p_limit: 25,
          p_offset: 0,
        },
      );
      if (error) throw error;
      if (
        currentUserIdRef.current !== requestedUserId ||
        deviceHistoryRequestVersionRef.current !== requestVersion
      ) {
        return;
      }
      if (
        !Array.isArray(data?.visits) ||
        !Number.isInteger(data?.total_count) ||
        data.total_count < 0
      ) {
        throw new Error("The device visit response was invalid.");
      }
      setDeviceActivityVisits(data.visits);
      setDeviceActivityVisitsTotal(data.total_count);
      setDeviceActivityVisitsHasMore(
        data.visits.length < data.total_count,
      );
    } catch (error) {
      if (deviceHistoryRequestVersionRef.current !== requestVersion) {
        return;
      }
      console.error("Device visit history load error:", error);
      setDeviceActivityVisitsError("Device activity could not be loaded.");
    } finally {
      if (deviceHistoryRequestVersionRef.current === requestVersion) {
        setDeviceActivityVisitsLoading(false);
      }
    }
  };

  const loadMoreDeviceVisitHistory = async () => {
    if (
      !isAdmin ||
      !expandedDeviceActivityId ||
      !deviceActivityVisitsHasMore ||
      deviceActivityVisitsLoadingMore
    ) {
      return;
    }

    const requestedUserId = user?.id;
    const deviceUuid = expandedDeviceActivityId;
    const requestVersion = ++deviceHistoryRequestVersionRef.current;
    setDeviceActivityVisitsLoadingMore(true);
    setDeviceActivityVisitsError("");
    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "get_admin_device_visit_history",
        {
          p_device_uuid: deviceUuid,
          p_limit: 25,
          p_offset: deviceActivityVisits.length,
        },
      );
      if (error) throw error;
      if (
        currentUserIdRef.current !== requestedUserId ||
        deviceHistoryRequestVersionRef.current !== requestVersion
      ) {
        return;
      }
      if (
        !Array.isArray(data?.visits) ||
        !Number.isInteger(data?.total_count) ||
        data.total_count < 0
      ) {
        throw new Error("The device visit response was invalid.");
      }
      setDeviceActivityVisits((current) => [...current, ...data.visits]);
      setDeviceActivityVisitsTotal(data.total_count);
      setDeviceActivityVisitsHasMore(
        deviceActivityVisits.length + data.visits.length <
          data.total_count,
      );
    } catch (error) {
      if (
        currentUserIdRef.current !== requestedUserId ||
        deviceHistoryRequestVersionRef.current !== requestVersion
      ) {
        return;
      }
      console.error("Device visit history pagination error:", error);
      setDeviceActivityVisitsError("Device activity could not be loaded.");
    } finally {
      if (
        currentUserIdRef.current === requestedUserId &&
        deviceHistoryRequestVersionRef.current === requestVersion
      ) {
        setDeviceActivityVisitsLoadingMore(false);
      }
    }
  };

  const handleBackendRequestAction = async (request, action) => {
    if (!isAdmin || !request?.request_id || backendBusyRequestId) return;
    if (request.request_kind === "withdrawal") {
      setBackendActionMessage("Withdrawal requests cannot be processed.");
      return;
    }
    if (action === "decline" && !backendDeclineReason.trim()) {
      setBackendActionMessage("Enter a decline reason.");
      return;
    }
    setBackendBusyRequestId(request.request_id);
    setBackendActionMessage("");
    try {
      const actionId = globalThis.crypto.randomUUID();
      const functionName =
        action === "decline"
          ? "decline_deposit_request"
          : "approve_deposit_request";
      const parameters =
        action === "decline"
          ? {
              p_request_id: request.request_id,
              p_reason: backendDeclineReason.trim(),
              p_action_id: actionId,
            }
          : { p_request_id: request.request_id, p_action_id: actionId };
      const { error } = await requireSupabaseClient().rpc(
        functionName,
        parameters,
      );
      if (error) throw error;
      setBackendActionMessage(
        action === "approve"
          ? "Deposit approved and credited."
          : "Deposit failed.",
      );
      setBackendDeclineId(null);
      setBackendDeclineReason("");
      setBackendRefreshKey((key) => key + 1);
    } catch (error) {
      console.error("Backend request action error:", error);
      setBackendActionMessage(
        "The requested action could not be completed. Refresh and verify the current status.",
      );
      setBackendRefreshKey((key) => key + 1);
    } finally {
      setBackendBusyRequestId(null);
    }
  };

  const saveDepositFeeConfig = async (feePercent) => {
    if (!isAdmin || adminDepositFeeSaving) return;
    setAdminDepositFeeSaving(true);
    setBackendActionMessage("");
    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "set_deposit_fee_config",
        {
          p_fee_percent: feePercent,
          p_action_id: globalThis.crypto.randomUUID(),
        },
      );
      if (error) throw error;
      if (data?.success !== true) {
        throw new Error("The deposit fee configuration response is invalid.");
      }
      setDepositFeePercent(feePercent);
      setDepositFeeError("");
      setAdminDepositFeeDraft(
        feePercent === null ? "" : String(feePercent),
      );
      setBackendActionMessage(
        feePercent === null
          ? "Deposit fee cleared. New deposit requests are paused."
          : "Deposit fee updated successfully.",
      );
    } catch (error) {
      console.error("Deposit fee configuration update error:", error);
      setBackendActionMessage(
        "The deposit fee could not be updated. Refresh and verify the current configuration.",
      );
    } finally {
      setAdminDepositFeeSaving(false);
    }
  };

  const handleDepositFeeConfigSubmit = async (event) => {
    event.preventDefault();
    const text = adminDepositFeeDraft.trim();
    if (!/^(?:\d+(?:\.\d{0,4})?|\.\d{1,4})$/.test(text)) {
      setBackendActionMessage(
        "Enter a valid fee percentage below 100 with up to four decimal places.",
      );
      return;
    }
    const feePercent = Number(text);
    if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent >= 100) {
      setBackendActionMessage(
        "Enter a valid fee percentage below 100 with up to four decimal places.",
      );
      return;
    }
    await saveDepositFeeConfig(feePercent);
  };

  const handleSupportRequestSubmit = async (event) => {
    event.preventDefault();
    setSupportSuccess("");
    setSupportError("");

    const subject = supportSubject.trim();
    const message = supportMessage.trim();
    if (!subject || !message) {
      setSupportError("Enter a subject and message.");
      return;
    }
    if (!SUPPORT_CATEGORIES.includes(supportCategory)) {
      setSupportError("Choose a valid support category.");
      return;
    }
    if (!user?.id) {
      setSupportError("Sign in to submit a support request.");
      return;
    }

    const requestedUserId = user.id;
    setSupportSubmitting(true);
    try {
      const { data, error } = await requireSupabaseClient()
        .from("support_requests")
        .insert({
          user_id: requestedUserId,
          subject,
          category: supportCategory,
          message,
        })
        .select("id, subject, category, message, status, created_at")
        .single();

      if (error) throw error;
      if (currentUserIdRef.current !== requestedUserId) return;
      setSupportRequests((currentRequests) => [data, ...currentRequests]);
      setSupportSubject("");
      setSupportCategory("account");
      setSupportMessage("");
      setSupportSuccess("Your support request has been submitted.");
    } catch (err) {
      if (currentUserIdRef.current !== requestedUserId) return;
      console.error("Support request submission error:", err);
      setSupportError(
        "Could not submit your support request. Please try again.",
      );
    } finally {
      if (currentUserIdRef.current === requestedUserId) {
        setSupportSubmitting(false);
      }
    }
  };

  const handleDemoTransfer = async (e) => {
    e.preventDefault();
    setTransferMessage("");

    const isAdminSend = walletSubTab === "admin-send";
    const amount = Number(transferAmount);

    if (!transferEmail.trim() || !Number.isFinite(amount) || amount <= 0) {
      setTransferMessage(
        "Enter a recipient email and an amount greater than zero.",
      );
      return;
    }

    if (transferEmail.trim().toLowerCase() === user?.email?.toLowerCase()) {
      setTransferMessage("You cannot transfer assets to your own account.");
      return;
    }

    const recipientEmail = transferEmail.trim();
    const payload = JSON.stringify([
      user?.id,
      recipientEmail.toLowerCase(),
      transferAsset,
      amount,
      isAdminSend,
    ]);
    if (!user?.id) {
      setTransferMessage("Sign in before sending a transfer.");
      return;
    }

    if (transferInFlightRef.current) return;
    transferInFlightRef.current = true;

    const requestStorageKey = `coinmaster.pending-${isAdminSend ? "admin-send" : "transfer"}.${user.id}`;
    let pendingRequest;
    let fingerprint;

    try {
      fingerprint = await fingerprintTransferPayload(payload);
      const storedRequest = globalThis.localStorage.getItem(requestStorageKey);

      if (storedRequest) {
        pendingRequest = JSON.parse(storedRequest);
        if (
          !pendingRequest ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            pendingRequest.requestId,
          ) ||
          typeof pendingRequest.payloadFingerprint !== "string"
        ) {
          throw new Error("The saved transfer request is invalid.");
        }

        if (pendingRequest.payloadFingerprint !== fingerprint) {
          setTransferMessage(
            "A previous transfer has an unconfirmed result. Retry with the same recipient, asset, and amount before starting another transfer.",
          );
          transferInFlightRef.current = false;
          return;
        }
      } else {
        const requestId = globalThis.crypto?.randomUUID?.();
        if (!requestId) {
          throw new Error("This browser cannot create a secure request ID.");
        }

        pendingRequest = { requestId, payloadFingerprint: fingerprint };
        globalThis.localStorage.setItem(
          requestStorageKey,
          JSON.stringify(pendingRequest),
        );
      }
    } catch (err) {
      console.error("Transfer retry-key setup error:", err);
      setTransferMessage(
        "Could not prepare a safe transfer retry key. Allow browser storage and secure cryptography, then retry.",
      );
      transferInFlightRef.current = false;
      return;
    }

    setTransferLoading(true);
    let outcomeUnknown = true;
    let retryKeyClearFailed = false;

    try {
      const { error } = await requireSupabaseClient().rpc(
        isAdminSend ? "admin_send_demo_asset" : "transfer_demo_asset",
        {
          p_recipient_email: recipientEmail,
          p_asset: transferAsset,
          p_amount: amount,
          p_request_id: pendingRequest.requestId,
        },
      );

      if (error) {
        if (error.code) {
          outcomeUnknown = false;
          try {
            globalThis.localStorage.removeItem(requestStorageKey);
          } catch (storageError) {
            retryKeyClearFailed = true;
            console.error("Transfer retry-key cleanup error:", storageError);
          }
        }
        throw error;
      }

      outcomeUnknown = false;
      try {
        globalThis.localStorage.removeItem(requestStorageKey);
        setTransferMessage(
          `${isAdminSend ? "Admin send" : "Transfer"} of ${amount} ${transferAsset} completed.`,
        );
        setTransferEmail("");
        setTransferAmount("");
      } catch (storageError) {
        retryKeyClearFailed = true;
        console.error("Transfer retry-key cleanup error:", storageError);
        setTransferMessage(
          "Transfer completed, but the browser could not clear its retry key. Retry with the same recipient, asset, and amount to confirm it safely.",
        );
      }

      setWalletLoading(true);
      await Promise.all([fetchWalletBalances(), refreshAccountActivity()]);
    } catch (err) {
      console.error("Demo transfer error:", err);

      setTransferMessage(
        `${err?.message || "Transfer result could not be confirmed."}${outcomeUnknown ? tx(" Retry with the same recipient, asset, and amount to reuse the request ID.") : retryKeyClearFailed ? tx(" Clear this site’s saved data before starting another transfer.") : ""}`,
      );
    } finally {
      setTransferLoading(false);
      transferInFlightRef.current = false;
    }
  };

  const handleSavePryConfig = async (event) => {
    event.preventDefault();
    if (!isAdmin || pryConfigSaving) return;

    const numericSettings = [
      pryConfig.current_price,
      pryConfig.lower_limit,
      pryConfig.upper_limit,
      pryConfig.movement_speed,
      pryConfig.volatility,
    ].map(Number);
    const [currentPrice, lowerLimit, upperLimit, movementSpeed, volatility] =
      numericSettings;
    if (
      numericSettings.some((value) => !Number.isFinite(value)) ||
      lowerLimit <= 0 ||
      upperLimit < lowerLimit ||
      currentPrice < lowerLimit ||
      currentPrice > upperLimit ||
      movementSpeed < 0 ||
      movementSpeed > 5 ||
      volatility < 0 ||
      volatility > 100
    ) {
      setPryConfigError(
        "Check the PRY price bounds, movement speed, and volatility values.",
      );
      return;
    }

    setPryConfigSaving(true);
    setPryConfigError("");
    setPryConfigMessage("");
    try {
      if (!globalThis.crypto?.randomUUID) {
        throw new Error("Secure request IDs are unavailable in this browser.");
      }
      const { data, error } = await requireSupabaseClient().rpc(
        "configure_pry",
        {
          p_current_price: currentPrice,
          p_price_mode: pryConfig.price_mode,
          p_lower_limit: lowerLimit,
          p_upper_limit: upperLimit,
          p_movement_speed: movementSpeed,
          p_volatility: volatility,
          p_paused: pryConfig.paused,
          p_request_id: globalThis.crypto.randomUUID(),
        },
      );
      if (error) throw error;
      if (!data || typeof data !== "object") {
        throw new Error("PRY settings were saved without a valid response.");
      }
      setPryConfig({
        current_price: String(data.current_price),
        price_mode: data.price_mode,
        lower_limit: String(data.lower_limit),
        upper_limit: String(data.upper_limit),
        movement_speed: String(data.movement_speed),
        volatility: String(data.volatility),
        paused: data.paused === true,
      });
      setPryConfigMessage(
        "PRY controls saved. The change is recorded in the admin audit history.",
      );
    } catch (error) {
      console.error("PRY admin configuration save error:", error);
      setPryConfigError(
        error?.message || "Could not save PRY price settings.",
      );
    } finally {
      setPryConfigSaving(false);
    }
  };

  const handleResolveAdminCreditRecipient = async () => {
    const identifier = adminCreditIdentifier.trim();
    if (!identifier) {
      setAdminCreditMessage(
        `Enter the recipient's ${adminCreditLookupBy === "email" ? tx("email") : tx("Supabase User ID")}.`,
      );
      return;
    }

    setAdminCreditLoading(true);
    setAdminCreditMessage("");
    setAdminCreditRecipient(null);
    setAdminCreditConfirmed(false);

    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "admin_resolve_demo_asset_recipient",
        {
          p_identifier: identifier,
          p_lookup_by: adminCreditLookupBy,
        },
      );

      if (error) throw error;
      if (
        typeof data?.user_id !== "string" ||
        typeof data?.email !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          data.user_id,
        )
      ) {
        throw new Error("Recipient lookup returned an invalid account.");
      }

      setAdminCreditRecipient({
        userId: data.user_id,
        email: data.email,
        lookupBy: adminCreditLookupBy,
        identifier,
      });
    } catch (err) {
      console.error("Admin recipient lookup error:", err);
      setAdminCreditMessage(
        err?.message || "Could not resolve the recipient account.",
      );
    } finally {
      setAdminCreditLoading(false);
    }
  };

  const handleAdminCredit = async (e) => {
    e.preventDefault();
    setAdminCreditMessage("");

    const amount = Number(adminCreditAmount);
    if (!adminCreditRecipient) {
      setAdminCreditMessage("Resolve and confirm a recipient first.");
      return;
    }
    if (!adminCreditConfirmed) {
      setAdminCreditMessage("Confirm the resolved recipient before crediting.");
      return;
    }
    if (
      adminCreditRecipient.lookupBy !== adminCreditLookupBy ||
      adminCreditRecipient.identifier !== adminCreditIdentifier.trim()
    ) {
      setAdminCreditRecipient(null);
      setAdminCreditMessage("Resolve the current recipient before crediting.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setAdminCreditMessage("Enter a valid amount greater than zero.");
      return;
    }
    if (adminCreditInFlightRef.current || !user?.id) return;

    adminCreditInFlightRef.current = true;
    const requestStorageKey = `coinmaster.pending-admin-credit.${user.id}`;
    const payload = JSON.stringify([
      user.id,
      adminCreditRecipient.userId,
      adminCreditAsset,
      amount,
    ]);
    let pendingRequest;
    let outcomeUnknown = true;
    let retryKeyClearFailed = false;

    try {
      const fingerprint = await fingerprintTransferPayload(payload);
      const storedRequest = globalThis.localStorage.getItem(requestStorageKey);

      if (storedRequest) {
        pendingRequest = JSON.parse(storedRequest);
        if (
          !pendingRequest ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            pendingRequest.requestId,
          ) ||
          typeof pendingRequest.payloadFingerprint !== "string"
        ) {
          throw new Error("The saved admin credit request is invalid.");
        }
        if (pendingRequest.payloadFingerprint !== fingerprint) {
          setAdminCreditMessage(
            "A previous credit has an unconfirmed result. Retry with the same recipient, asset, and amount before starting another credit.",
          );
          return;
        }
      } else {
        const requestId = globalThis.crypto?.randomUUID?.();
        if (!requestId) {
          throw new Error("This browser cannot create a secure request ID.");
        }
        pendingRequest = { requestId, payloadFingerprint: fingerprint };
        globalThis.localStorage.setItem(
          requestStorageKey,
          JSON.stringify(pendingRequest),
        );
      }

      setAdminCreditLoading(true);
      const { error } = await requireSupabaseClient().rpc(
        "admin_credit_demo_asset",
        {
          p_user_id: adminCreditRecipient.userId,
          p_asset: adminCreditAsset,
          p_amount: amount,
          p_request_id: pendingRequest.requestId,
        },
      );

      if (error) {
        if (error.code) {
          outcomeUnknown = false;
          try {
            globalThis.localStorage.removeItem(requestStorageKey);
          } catch (storageError) {
            retryKeyClearFailed = true;
            console.error(
              "Admin credit retry-key cleanup error:",
              storageError,
            );
          }
        }
        throw error;
      }

      outcomeUnknown = false;
      try {
        globalThis.localStorage.removeItem(requestStorageKey);
        setAdminCreditMessage(
          `Credited ${amount} ${adminCreditAsset} to ${adminCreditRecipient.email}.`,
        );
        setAdminCreditAmount("");
      } catch (storageError) {
        retryKeyClearFailed = true;
        console.error("Admin credit retry-key cleanup error:", storageError);
        setAdminCreditMessage(
          "Credit completed, but the browser could not clear its retry key. Retry with the same recipient, asset, and amount to confirm it safely.",
        );
      }
    } catch (err) {
      console.error("Admin asset credit error:", err);
      setAdminCreditMessage(
        `${err?.message || "Credit result could not be confirmed."}${outcomeUnknown ? tx(" Retry with the same recipient, asset, and amount to reuse the request ID.") : retryKeyClearFailed ? tx(" Clear this site’s saved data before starting another credit.") : ""}`,
      );
    } finally {
      setAdminCreditLoading(false);
      adminCreditInFlightRef.current = false;
    }
  };

  const handleCopyWalletId = async () => {
    if (!user?.id) return;

    try {
      await globalThis.navigator.clipboard.writeText(user.id);
      setWalletIdCopyMessage("");
      setWalletIdCopied(true);
      globalThis.setTimeout(() => setWalletIdCopied(false), 2000);
    } catch (err) {
      console.error("Wallet account ID copy error:", err);
      setWalletIdCopyMessage(
        "Could not copy the account ID. Select and copy it manually.",
      );
    }
  };

  // Handle Standalone Sign In / Sign Up
  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError("");
    setAuthSuccess("");
    setCanResendConfirmation(false);
    if (authMode === "signup") {
      const todayValue = getDateInputToday();
      const username = authUsername.trim();
      if (!authFirstName.trim() || !authLastName.trim()) {
        setAuthError("Enter your first and last name.");
        return;
      }
      if (!/^[A-Za-z0-9_]{3,30}$/.test(username)) {
        setAuthError(
          "Username must be 3-30 characters using letters, numbers, or underscores.",
        );
        return;
      }
      if (!authDateOfBirth || authDateOfBirth >= todayValue) {
        setAuthError("Enter a valid date of birth in the past.");
        return;
      }
      if (!selectedCountry || !selectedCurrency) {
        setAuthError("Choose your country to continue registration.");
        return;
      }
      if (authPassword.length < 8) {
        setAuthError("Password must contain at least 8 characters.");
        return;
      }
      if (authPassword !== authPasswordConfirmation) {
        setAuthError("Passwords do not match.");
        return;
      }
    }
    setAuthLoading(true);

    try {
      if (authMode === "login") {
        const { error } = await requireSupabaseClient().auth.signInWithPassword(
          {
            email: authEmail,
            password: authPassword,
          },
        );

        if (error) {
          const message = getAuthenticationErrorMessage(error);
          setAuthError(message);
          setCanResendConfirmation(
            message ===
              "Email not confirmed. Resend the confirmation email below.",
          );
        }
      } else {
        const { error } = await requireSupabaseClient().auth.signUp({
          email: authEmail.trim(),
          password: authPassword,
          options: {
            data: buildSignupMetadata({
              firstName: authFirstName,
              lastName: authLastName,
              username: authUsername,
              dateOfBirth: authDateOfBirth,
              country: selectedCountry,
              language: selectedLanguage,
              currency: selectedCurrency,
              selectedPlan,
            }),
          },
        });

        if (error) {
          setAuthError(
            error.message?.toLowerCase().includes("username")
              ? "That username is already taken. Choose another."
              : getAuthenticationErrorMessage(error),
          );
        } else {
          setAuthSuccess(
            "Account created! Please check your email for confirmation.",
          );
          setCanResendConfirmation(true);
        }
      }
    } catch (err) {
      console.error("Authentication request error:", err);
      setAuthError(getAuthenticationErrorMessage(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handlePasswordRecoverySubmit = async (event) => {
    event.preventDefault();
    setAuthError("");
    setAuthSuccess("");
    setAuthLoading(true);

    try {
      const { error } =
        await requireSupabaseClient().auth.resetPasswordForEmail(
          authEmail.trim(),
          {
            redirectTo: `${globalThis.location.origin}/`,
          },
        );

      if (error) {
        setAuthError(getAuthenticationErrorMessage(error));
      } else {
        setAuthSuccess(
          "If an account exists for this email, password reset instructions have been sent.",
        );
      }
    } catch (err) {
      console.error("Password recovery request error:", err);
      setAuthError(getAuthenticationErrorMessage(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleResendConfirmation = async () => {
    setAuthError("");
    setAuthSuccess("");
    setAuthLoading(true);

    try {
      const { error } = await requireSupabaseClient().auth.resend({
        type: "signup",
        email: authEmail.trim(),
      });

      if (error) {
        setAuthError(getAuthenticationErrorMessage(error));
      } else {
        setAuthSuccess("Confirmation email sent. Check your inbox.");
      }
    } catch (err) {
      console.error("Confirmation email resend error:", err);
      setAuthError(getAuthenticationErrorMessage(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handlePasswordResetSubmit = async (event) => {
    event.preventDefault();
    setAuthError("");
    setAuthSuccess("");

    if (!recoverySessionValid || !user?.id) {
      setAuthMode("recovery");
      setAuthError(
        "This password reset link could not be verified. Request a new link and try again.",
      );
      return;
    }

    if (authPassword !== authPasswordConfirmation) {
      setAuthError("Passwords do not match.");
      return;
    }

    setAuthLoading(true);
    try {
      const { error } = await requireSupabaseClient().auth.updateUser({
        password: authPassword,
      });

      if (error) {
        setAuthError(getAuthenticationErrorMessage(error));
      } else {
        try {
          globalThis.sessionStorage.removeItem(
            PASSWORD_RECOVERY_STATE_STORAGE_KEY,
          );
        } catch (storageError) {
          console.error(
            "Password recovery state cleanup error:",
            storageError,
          );
        }
        setAuthPassword("");
        setAuthPasswordConfirmation("");
        setAuthSuccess("Your password has been updated.");
      }
    } catch (err) {
      console.error("Password reset error:", err);
      setAuthError(getAuthenticationErrorMessage(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const returnFromPasswordReset = () => {
    setRecoverySessionValid(false);
    try {
      globalThis.sessionStorage.removeItem(PASSWORD_RECOVERY_STATE_STORAGE_KEY);
    } catch (err) {
      console.error("Password recovery state cleanup error:", err);
    }
    setAuthMode("login");
    setAuthError("");
    setAuthSuccess("");
    setAuthPassword("");
    setAuthPasswordConfirmation("");
    setOnboardingStage("landing");
  };

  const beginPasswordRecovery = () => {
    setRecoverySessionValid(false);
    try {
      globalThis.sessionStorage.removeItem(PASSWORD_RECOVERY_STATE_STORAGE_KEY);
    } catch (err) {
      console.error("Password recovery state cleanup error:", err);
    }
    setAuthMode("recovery");
    setAuthError("");
    setAuthSuccess("");
    setCanResendConfirmation(false);
  };

  const isPasswordReset = authMode === "reset" && recoverySessionValid;

  const handleSignOut = async () => {
    setUserDropdownOpen(false);

    try {
      const { error } = await requireSupabaseClient().auth.signOut();
      if (error) throw error;
    } catch (err) {
      console.error("Sign-out error:", err);
      setAuthError("Could not sign out. Please try again.");
    }
  };

  const handleDepositSubmit = async (event) => {
    event.preventDefault();
    setDepositValidationError("");
    const supportedNetworks = WITHDRAWAL_NETWORKS[depositAsset] || [];
    const assetPrecision = getDepositAssetPrecision(
      depositAsset,
      depositNetwork,
    );

    if (depositFeeLoading) {
      setDepositValidationError("Deposit fee configuration is loading.");
      return;
    }
    if (depositFeePercent === null) {
      setDepositValidationError(
        depositFeeError ||
          "Deposit fees have not been configured. Please contact support.",
      );
      return;
    }

    if (depositStep === 1) {
      if (!supportedNetworks.length) {
        setDepositValidationError("Select a supported asset.");
        return;
      }
      if (!supportedNetworks.includes(depositNetwork)) {
        setDepositValidationError("Select a supported network.");
        return;
      }
      setDepositStep(2);
      return;
    }

    if (depositStep === 2) {
      if (
        !getDepositFeeDetails(
          depositAmount,
          depositFeePercent,
          assetPrecision,
        ) ||
        (depositAmountDenomination === "display" &&
          !getDisplayDepositFeeDetails(
            depositDisplayAmount,
            depositFeePercent,
          ))
      ) {
        setDepositValidationError(
          assetPrecision === 6
            ? "Enter a valid amount with no more than six decimal places."
            : "Enter a valid amount with no more than eight decimal places.",
        );
        return;
      }
      setDepositSubmitting(true);
      try {
        const { data, error } = await requireSupabaseClient().rpc(
          "get_internal_deposit_reference",
          { p_asset: depositAsset, p_network: depositNetwork },
        );
        if (error) throw error;
        if (
          typeof data?.address !== "string" ||
          !data.address.length ||
          data.address.endsWith("*****") ||
          data.asset !== depositAsset ||
          data.network !== depositNetwork
        ) {
          throw new Error("The deposit reference response is invalid.");
        }
        setDepositReferenceAddress(data.address);
        setDepositStep(3);
      } catch (error) {
        console.error(
          "Deposit reference lookup error:",
          formatSupabaseError(error, "Could not load deposit reference"),
        );
        setDepositValidationError(
          error?.message?.includes("No internal deposit reference")
            ? "A deposit reference is not available for this asset and network. Contact support."
            : "Could not load the deposit reference. Please try again.",
        );
      } finally {
        setDepositSubmitting(false);
      }
      return;
    }

    if (depositStep === 3) {
      if (!depositReferenceAddress) {
        setDepositValidationError(
          "Could not load the deposit reference. Please try again.",
        );
        return;
      }
      setDepositValidationError("");
      setDepositStep(4);
      return;
    }

    if (!user?.id || depositSubmitting) return;
    const feeDetails = getDepositFeeDetails(
      depositAmount,
      depositFeePercent,
      assetPrecision,
    );
    if (
      !feeDetails ||
      !supportedNetworks.includes(depositNetwork) ||
      !depositReferenceAddress
    ) {
      setDepositValidationError(
        "Deposit details are invalid. Review the asset, network, and amount.",
      );
      return;
    }

    setDepositSubmitting(true);
    try {
      const storageKey = `coinmaster.pending-deposit.${user.id}`;
      const payload = JSON.stringify([
        user.id,
        depositAsset,
        depositNetwork,
        feeDetails.grossAmount,
      ]);
      const stored = globalThis.localStorage.getItem(storageKey);
      let actionId;
      if (stored) {
        const pending = JSON.parse(stored);
        if (
          pending?.payload !== payload ||
          typeof pending?.requestId !== "string"
        ) {
          throw new Error(
            "A previous deposit request has an unresolved result.",
          );
        }
        actionId = pending.requestId;
      } else {
        actionId = globalThis.crypto.randomUUID();
        globalThis.localStorage.setItem(
          storageKey,
          JSON.stringify({ payload, requestId: actionId }),
        );
      }

      const { data, error } = await requireSupabaseClient().rpc(
        "create_deposit_request",
        {
          p_asset: depositAsset,
          p_network: depositNetwork,
          p_amount: feeDetails.grossAmount,
          p_expected_fee_percent: depositFeePercent,
          p_idempotency_key: actionId,
        },
      );
      if (error) throw error;
      if (
        !data?.request_id ||
        !["pending", "verified", "completed", "failed"].includes(
          data.status,
        ) ||
        data.asset !== depositAsset ||
        data.network !== depositNetwork ||
        typeof data.address !== "string" ||
        !data.address.length ||
        data.address.endsWith("*****") ||
        Number(data.amount) !== feeDetails.grossAmount ||
        !Number.isFinite(Number(data.fee_percent)) ||
        Number(data.fee_percent) < 0 ||
        Number(data.fee_percent) >= 100 ||
        !Number.isFinite(Number(data.fee_amount)) ||
        !Number.isFinite(Number(data.net_amount))
      ) {
        throw new Error("The deposit request response is invalid.");
      }
      globalThis.localStorage.removeItem(storageKey);
      if (currentUserIdRef.current !== user.id) return;
      setDepositPollingUserId(user.id);
      setDepositStep(1);
      setDepositAsset("BTC");
      setDepositNetwork(WITHDRAWAL_NETWORKS.BTC[0]);
      setDepositAmount("");
      setDepositDisplayAmount("");
      setDepositAmountDenomination("asset");
      setDepositReferenceAddress("");
      setActiveTab("dashboard");
      void refreshAccountActivity();
      fetchWalletBalances();
    } catch (error) {
      console.error("Deposit request submission error:", error);
      if (error?.message?.includes("fee configuration changed")) {
        try {
          const { data, error: configError } =
            await requireSupabaseClient().rpc("get_deposit_fee_config");
          if (configError) throw configError;
          const rate =
            data?.fee_percent === null ? null : Number(data?.fee_percent);
          if (
            !data ||
            !Object.hasOwn(data, "fee_percent") ||
            (rate !== null &&
              (!Number.isFinite(rate) || rate < 0 || rate >= 100))
          ) {
            throw new Error("The updated deposit fee configuration is invalid.");
          }
          if (currentUserIdRef.current === user.id) {
            setDepositFeePercent(rate);
            setAdminDepositFeeDraft(rate === null ? "" : String(rate));
            setDepositFeeError("");
            setDepositValidationError(
              "The deposit fee changed. Review the updated fee and try again.",
            );
          }
        } catch (configError) {
          console.error(
            "Deposit fee configuration refresh error:",
            formatSupabaseError(
              configError,
              "Could not refresh deposit fee configuration",
            ),
          );
          if (currentUserIdRef.current === user.id) {
            setDepositFeePercent(null);
            setDepositFeeError(
              "Could not load the deposit fee configuration. Deposits are unavailable until it can be verified.",
            );
            setDepositValidationError(
              "Could not verify the current deposit fee. Please try again.",
            );
          }
        }
      } else if (error?.message?.includes("Deposit fees are not configured")) {
        setDepositFeePercent(null);
        setDepositValidationError(
          "Deposit fees have not been configured. Please contact support.",
        );
      } else {
        setDepositValidationError(
          "Could not submit the deposit request. Please review the details and try again.",
        );
      }
    } finally {
      setDepositSubmitting(false);
    }
  };

  const handleWithdrawSubmit = async (event) => {
    event.preventDefault();

    if (withdrawStep === 1) {
      if (!withdrawMethod) {
        setWithdrawValidationError("Select an asset to continue.");
        return;
      }
      setWithdrawValidationError("");
      setWithdrawStep(2);
      return;
    }

    if (withdrawStep === 2) {
      const withdrawalDetails = getWithdrawalFeeDetails(withdrawAmount);
      if (!withdrawalDetails) {
        setWithdrawValidationError(
          "Enter a valid amount with no more than eight decimal places.",
        );
        return;
      }
      setWithdrawValidationError("");
      setWithdrawStep(3);
      return;
    }

    if (withdrawStep === 3) {
      if (withdrawAddress.trim().length < 8) {
        setWithdrawValidationError(
          "Enter a valid destination address to continue.",
        );
        return;
      }
      setWithdrawValidationError("");
      setWithdrawStep(4);
      return;
    }

    if (withdrawStep === 4) {
      if (!WITHDRAWAL_NETWORKS[withdrawMethod]?.includes(withdrawNetwork)) {
        setWithdrawValidationError("Select a network to continue.");
        return;
      }
      setWithdrawValidationError("");
      setWithdrawStep(5);
      return;
    }

    if (withdrawStep === 5) {
      if (withdrawSubmitting || withdrawStopped) return;
      setWithdrawSubmitting(true);
      await new Promise((resolve) => globalThis.setTimeout(resolve, 800));
      setWithdrawSubmitting(false);
      setWithdrawStopped(true);
      setWithdrawErrorModal(true);
    }
  };

  const getUserInitials = () => {
    if (!user || !user.email) return "CM";
    return user.email.substring(0, 2).toUpperCase();
  };

  const currencyKey = displayCurrency;
  const unreadNotificationCount = notifications.filter(
    (notification) => !notification.read_at,
  ).length;
  const marketTickers = PRICED_CRYPTO_ASSETS.map((asset) => {
    const quote = cryptoPrices[asset.id]?.[currencyKey];
    const change = quote?.change;

    return {
      ...asset,
      symbol: `${asset.symbol}/${displayCurrency}`,
      price: quote?.price,
      change:
        change === null || change === undefined
          ? tx("24h change unavailable")
          : `${change >= 0 ? "+" : ""}${formatNumber(
              Math.abs(change),
              appLocale,
              {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              },
            )}%`,
      positive: change !== null && change !== undefined && change >= 0,
    };
  });

  const handleDisplayCurrencyChange = (event) => {
    const nextCurrency = event.target.value;
    if (!DISPLAY_CURRENCIES.includes(nextCurrency)) return;

    void updateLandingPreference("currency", nextCurrency);
  };

  const subscriptionPaymentAssets = [
    ...new Set(subscriptionPaymentOptions.map((wallet) => wallet.asset)),
  ];
  const subscriptionPaymentNetworks = subscriptionPaymentOptions
    .filter((wallet) => wallet.asset === subscriptionPaymentAsset)
    .map((wallet) => wallet.network);
  const selectedSubscriptionWallet = subscriptionPaymentOptions.find(
    (wallet) =>
      wallet.asset === subscriptionPaymentAsset &&
      wallet.network === subscriptionPaymentNetwork,
  );

  const handleSubscriptionRequest = async (planKey) => {
    if (!user?.id || subscriptionBusy || !Object.hasOwn(PLAN_PRICES, planKey)) {
      return;
    }
    setSubscriptionCheckoutPlan(planKey);
    setSubscriptionPaymentOptions([]);
    setSubscriptionPaymentOptionsLoading(true);
    setSubscriptionPaymentOptionsError("");
    setSubscriptionPaymentAsset("");
    setSubscriptionPaymentNetwork("");
    setSubscriptionActionMessage("");
    setSubscriptionError("");
  };

  const handleSubscriptionCheckoutSubmit = async (event) => {
    event.preventDefault();
    if (
      !user?.id ||
      !subscriptionCheckoutPlan ||
      subscriptionBusy ||
      !Object.hasOwn(PLAN_PRICES, subscriptionCheckoutPlan)
    ) {
      return;
    }
    if (
      subscriptionPaymentOptionsLoading ||
      !selectedSubscriptionWallet?.address
    ) {
      setSubscriptionError("Select a configured cryptocurrency wallet.");
      return;
    }

    setSubscriptionBusy(true);
    setSubscriptionError("");
    setSubscriptionActionMessage("");
    let actionId = subscriptionRequestActionIdsRef.current.get(
      subscriptionCheckoutPlan,
    );
    if (!actionId) {
      actionId = globalThis.crypto.randomUUID();
      subscriptionRequestActionIdsRef.current.set(
        subscriptionCheckoutPlan,
        actionId,
      );
    }
    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "request_subscription_wallet_change",
        {
          p_plan_key: subscriptionCheckoutPlan,
          p_idempotency_key: actionId,
          p_asset: selectedSubscriptionWallet.asset,
          p_network: selectedSubscriptionWallet.network,
          p_destination_address: selectedSubscriptionWallet.address,
        },
      );
      if (error) throw error;
      if (
        !data?.request_id ||
        !["pending", "approved", "rejected"].includes(data.status)
      ) {
        throw new Error("The subscription request response was invalid.");
      }
      subscriptionRequestActionIdsRef.current.delete(
        subscriptionCheckoutPlan,
      );
      setSubscriptionActionMessage(
        data.status === "pending"
          ? "Plan change pending review. Your plan will activate once approved."
          : data.status === "approved"
            ? "Subscription request approved."
            : "Subscription request rejected.",
      );
      setSubscriptionCheckoutPlan(null);
      setActiveTab("dashboard");
      setSubscriptionLoading(true);
      setAdminSubscriptionLoading(true);
      setSubscriptionRefreshKey((key) => key + 1);
      setAdminSubscriptionRefreshKey((key) => key + 1);
    } catch (error) {
      console.error("Subscription request error:", error);
      setSubscriptionError(
        formatSupabaseError(error, "Could not submit the subscription request."),
      );
    } finally {
      setSubscriptionBusy(false);
    }
  };

  const handleMarketCoinSelect = (coin) => {
    setMarketChart([]);
    setMarketChartTimeframe("1D");
    setMarketChartLoading(true);
    setMarketChartError("");
    setMarketChartUpdatedAt(null);
    setMarketChartStale(false);
    setSelectedMarketCoin(coin);
  };

  const handleBotControl = async (action) => {
    if (!user?.id || botBusy || !["start", "pause", "stop"].includes(action)) {
      return;
    }
    setBotBusy(true);
    setBotLoading(true);
    setBotError("");
    setBotMessage("");
    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "set_bot_state",
        {
          p_action: action,
          p_action_id: globalThis.crypto.randomUUID(),
        },
      );
      if (error) throw error;
      setBotMessage(
        action === "start"
          ? "Bot started. It will process only through the scheduled server engine."
          : action === "pause"
            ? "Bot paused. Open positions remain available for intervention."
            : "Bot stopped. It cannot open new positions.",
      );
      setBotRefreshKey((key) => key + 1);
    } catch (error) {
      console.error("Bot control error:", error);
      setBotError(formatSupabaseError(error, "Could not update the bot."));
    } finally {
      setBotBusy(false);
    }
  };

  const handleBotConfigSubmit = async (event) => {
    event.preventDefault();
    if (!user?.id || botConfigSaving) return;
    setBotConfigSaving(true);
    setBotError("");
    setBotMessage("");
    try {
      const { error } = await requireSupabaseClient().rpc("configure_my_bot", {
        p_fast_ema_period: Number(
          botConfigDraft.fast_ema_period ??
            botStatus?.bot?.fast_ema_period ??
            BOT_CONFIG_DEFAULTS.fast_ema_period,
        ),
        p_slow_ema_period: Number(
          botConfigDraft.slow_ema_period ??
            botStatus?.bot?.slow_ema_period ??
            BOT_CONFIG_DEFAULTS.slow_ema_period,
        ),
        p_stop_loss_pct: Number(
          botConfigDraft.stop_loss_pct ??
            botStatus?.bot?.stop_loss_pct ??
            BOT_CONFIG_DEFAULTS.stop_loss_pct,
        ),
        p_take_profit_pct: Number(
          botConfigDraft.take_profit_pct ??
            botStatus?.bot?.take_profit_pct ??
            BOT_CONFIG_DEFAULTS.take_profit_pct,
        ),
        p_risk_per_trade_pct: Number(
          botConfigDraft.risk_per_trade_pct ??
            botStatus?.bot?.risk_per_trade_pct ??
            BOT_CONFIG_DEFAULTS.risk_per_trade_pct,
        ),
        p_daily_loss_pause_pct: Number(
          botConfigDraft.daily_loss_pause_pct ??
            botStatus?.bot?.daily_loss_pause_pct ??
            BOT_CONFIG_DEFAULTS.daily_loss_pause_pct,
        ),
        p_abnormal_move_pct: Number(
          botConfigDraft.abnormal_move_pct ??
            botStatus?.bot?.abnormal_move_pct ??
            BOT_CONFIG_DEFAULTS.abnormal_move_pct,
        ),
      });
      if (error) throw error;
      setBotMessage(
        "Strategy configuration saved. These proposed rules require backtesting before autonomous operation.",
      );
      setBotLoading(true);
      setBotRefreshKey((key) => key + 1);
    } catch (error) {
      console.error("Bot strategy configuration error:", error);
      setBotError(
        formatSupabaseError(error, "Could not save strategy configuration."),
      );
    } finally {
      setBotConfigSaving(false);
    }
  };

  const handleCloseBotTrade = async (trade) => {
    if (!trade?.trade_id || botBusy) return;
    setBotBusy(true);
    setBotLoading(true);
    setBotError("");
    setBotMessage("");
    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "close_my_bot_trade",
        {
          p_trade_id: trade.trade_id,
          p_action_id: globalThis.crypto.randomUUID(),
        },
      );
      if (error) throw error;
      setBotMessage("The open position was closed.");
      setBotRefreshKey((key) => key + 1);
    } catch (error) {
      console.error("Close bot trade error:", error);
      setBotError(formatSupabaseError(error, "Could not close the position."));
    } finally {
      setBotBusy(false);
    }
  };

  const handleAdminSubscriptionReview = async (request, decision) => {
    if (
      !isAdmin ||
      adminSubscriptionBusyId ||
      !request?.request_id ||
      !["approve", "reject"].includes(decision) ||
      (decision === "reject" && !adminSubscriptionReason.trim())
    ) {
      return;
    }

    const reason = adminSubscriptionReason.trim();
    const actionKey = `${request.request_id}:${decision}:${reason}`;
    let actionId = subscriptionReviewActionIdsRef.current.get(actionKey);
    if (!actionId) {
      actionId = globalThis.crypto.randomUUID();
      subscriptionReviewActionIdsRef.current.set(actionKey, actionId);
    }

    setAdminSubscriptionBusyId(request.request_id);
    setAdminSubscriptionError("");
    setAdminSubscriptionMessage("");
    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "review_subscription_request",
        {
          p_request_id: request.request_id,
          p_decision: decision,
          p_reason: reason,
          p_action_id: actionId,
        },
      );
      if (error) throw error;
      if (!data?.request_id || !data?.status) {
        throw new Error("The subscription decision response was invalid.");
      }
      subscriptionReviewActionIdsRef.current.delete(actionKey);
      setAdminSubscriptionReason("");
      setAdminSubscriptionMessage(
        decision === "approve"
          ? "Subscription request approved."
          : "Subscription request rejected.",
      );
      setAdminSubscriptionLoading(true);
      setSubscriptionLoading(true);
      setAdminSubscriptionRefreshKey((key) => key + 1);
      setSubscriptionRefreshKey((key) => key + 1);
    } catch (error) {
      console.error("Subscription review error:", error);
      setAdminSubscriptionError(
        formatSupabaseError(error, "Could not review the subscription request."),
      );
    } finally {
      setAdminSubscriptionBusyId(null);
    }
  };

  const handleFundTradingReserve = async (event) => {
    event.preventDefault();
    const amount = Number(adminReserveAmount);
    const reason = adminReserveReason.trim();
    if (
      !isAdmin ||
      adminReserveSubmitting ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !reason
    ) {
      setAdminSubscriptionError(
        "Enter a positive reserve amount and an audit reason.",
      );
      return;
    }

    const storageKey = `coinmaster.pending-trading-reserve.${user.id}`;
    let actionId;
    try {
      const savedRequest = globalThis.localStorage.getItem(storageKey);
      const parsedRequest = savedRequest ? JSON.parse(savedRequest) : null;
      actionId =
        parsedRequest?.amount === adminReserveAmount.trim() &&
        parsedRequest?.reason === reason
          ? parsedRequest.actionId
          : globalThis.crypto.randomUUID();
      if (!actionId) throw new Error("Reserve funding request ID is invalid.");
      globalThis.localStorage.setItem(
        storageKey,
        JSON.stringify({
          amount: adminReserveAmount.trim(),
          reason,
          actionId,
        }),
      );
    } catch (error) {
      console.error("Reserve funding request persistence error:", error);
      setAdminSubscriptionError(
        "The reserve funding request could not be saved safely in this browser.",
      );
      return;
    }

    setAdminReserveSubmitting(true);
    setAdminSubscriptionError("");
    setAdminSubscriptionMessage("");
    try {
      const { data, error } = await requireSupabaseClient().rpc(
        "fund_trading_capital_reserve",
        {
          p_amount: adminReserveAmount.trim(),
          p_reason: reason,
          p_action_id: actionId,
        },
      );
      if (error) throw error;
      if (!data?.success || !Number.isFinite(Number(data.balance))) {
        throw new Error("The reserve funding response was invalid.");
      }
      try {
        globalThis.localStorage.removeItem(storageKey);
      } catch (error) {
        console.error("Reserve funding idempotency cleanup error:", error);
        setAdminSubscriptionError(
          "The reserve was funded, but its retry key could not be cleared. Retrying the same amount and reason is safe.",
        );
      }
      setAdminReserveAmount("");
      setAdminReserveReason("");
      setAdminSubscriptionMessage("Trading capital reserve funded.");
      setAdminSubscriptionLoading(true);
      setAdminSubscriptionRefreshKey((key) => key + 1);
    } catch (error) {
      console.error("Trading reserve funding error:", error);
      setAdminSubscriptionError(
        formatSupabaseError(error, "Could not fund the trading capital reserve."),
      );
    } finally {
      setAdminReserveSubmitting(false);
    }
  };

  const totalWalletValue = walletBalances.reduce((total, wallet) => {
    const price = getCryptoPrice(cryptoPrices, wallet.asset, currencyKey);

    return Number.isFinite(price)
      ? total + Number(wallet.balance) * price
      : total;
  }, 0);

  const unpricedWalletCount = walletBalances.filter((wallet) => {
    return !Number.isFinite(
      getCryptoPrice(cryptoPrices, wallet.asset, currencyKey),
    );
  }).length;

  const pricedPortfolioAssets = walletBalances.map((wallet) => {
    const price = getCryptoPrice(cryptoPrices, wallet.asset, currencyKey);
    const value = Number.isFinite(price)
      ? Number(wallet.balance) * price
      : null;

    return {
      ...wallet,
      price,
      value,
      allocation:
        Number.isFinite(value) && totalWalletValue > 0
          ? (value / totalWalletValue) * 100
          : null,
    };
  });

  const marketEventItems = [
    ...(Number.isFinite(
      Number(marketGlobal?.market_cap_change_percentage_24h_usd),
    ) &&
    Math.abs(Number(marketGlobal.market_cap_change_percentage_24h_usd)) >= 2
      ? [{
          id: "global-market-cap",
          title: `Total crypto market cap moved ${Number(marketGlobal.market_cap_change_percentage_24h_usd) >= 0 ? "+" : ""}${formatNumber(Number(marketGlobal.market_cap_change_percentage_24h_usd), appLocale, { maximumFractionDigits: 2 })}% over 24 hours`,
          change: Number(marketGlobal.market_cap_change_percentage_24h_usd),
          updatedAt: marketUpdatedAt,
        }]
      : []),
    ...marketCoins
      .filter((coin) => Math.abs(Number(coin.price_change_percentage_24h)) >= 5)
      .sort((left, right) =>
        Math.abs(Number(right.price_change_percentage_24h)) -
        Math.abs(Number(left.price_change_percentage_24h)),
      )
      .slice(0, 7)
      .map((coin) => ({
        id: coin.id,
        title: `${coin.name} (${coin.symbol?.toUpperCase()}) moved ${Number(coin.price_change_percentage_24h) >= 0 ? "+" : ""}${formatNumber(Number(coin.price_change_percentage_24h), appLocale, { maximumFractionDigits: 2 })}% over 24 hours`,
        change: Number(coin.price_change_percentage_24h),
        updatedAt: coin.last_updated || marketUpdatedAt,
        coin,
      })),
  ];
  const portfolioHistory = (portfolioData?.history || []).filter(
    (snapshot) =>
      snapshot.total_value_usd !== null &&
      Number.isFinite(Number(snapshot.total_value_usd)),
  );
  const portfolioHistoryValues = portfolioHistory.map((snapshot) =>
    Number(snapshot.total_value_usd),
  );
  const portfolioHistoryMin = portfolioHistoryValues.length
    ? Math.min(...portfolioHistoryValues)
    : 0;
  const portfolioHistoryMax = portfolioHistoryValues.length
    ? Math.max(...portfolioHistoryValues)
    : 0;
  const portfolioHistoryRange =
    portfolioHistoryMax - portfolioHistoryMin || portfolioHistoryMax * 0.02 || 1;
  const portfolioHistoryPolyline = portfolioHistoryValues
    .map((value, index) => {
      const x = portfolioHistoryValues.length > 1
        ? (index / (portfolioHistoryValues.length - 1)) * 600
        : 300;
      const y = 110 - ((value - portfolioHistoryMin) / portfolioHistoryRange) * 100;
      return `${x},${y}`;
    })
    .join(" ");

  const timeframe = MARKET_CHART_TIMEFRAMES.find(
    (item) => item.value === marketChartTimeframe,
  ) || MARKET_CHART_TIMEFRAMES[2];
  const chartEndAt = Number(marketChart.at(-1)?.[0]) || 0;
  const chartCutoff = chartEndAt - timeframe.lookbackMs;
  const visibleMarketChart = marketChart.filter(
    (point) => Number(point[0]) >= chartCutoff,
  );
  const chartValues = visibleMarketChart.map((point) => Number(point[1]));
  const chartMin = chartValues.length ? Math.min(...chartValues) : 0;
  const chartMax = chartValues.length ? Math.max(...chartValues) : 0;
  const chartRange = chartMax - chartMin || chartMax * 0.02 || 1;
  const toChartPolyline = (values) =>
    values
      .map((value, index) => {
        if (!Number.isFinite(value)) return null;
        const x =
          (index / Math.max(visibleMarketChart.length - 1, 1)) * 100;
        const y = 100 - ((value - chartMin) / chartRange) * 100;
        return `${x},${y}`;
      })
      .filter(Boolean)
      .join(" ");
  const marketChartPricePath = toChartPolyline(chartValues);
  const marketChartSma20 = calculateSimpleMovingAverage(chartValues, 20);
  const marketChartSma50 = calculateSimpleMovingAverage(chartValues, 50);
  const marketChartRsi = calculateRelativeStrengthIndex(chartValues, 14).at(-1);
  const marketChartSma20Path = toChartPolyline(marketChartSma20);
  const marketChartSma50Path = toChartPolyline(marketChartSma50);
  const marketCoinsWithPry = pryPublicConfig
    ? [
        ...marketCoins,
        {
          id: "pry",
          symbol: "pry",
          name: "CoinMaster PRY",
          current_price: Number(pryPublicConfig.current_price),
          market_cap: null,
          market_cap_rank: null,
          total_volume: null,
          price_change_percentage_24h:
            cryptoPrices.pry?.USD?.change ?? null,
        },
      ]
    : marketCoins;

  const selectedAssetPrice = getCryptoPrice(
    cryptoPrices,
    selectedAsset.symbol,
    currencyKey,
  );
  const selectedDestinationAssetPrice = getCryptoPrice(
    cryptoPrices,
    selectedDestinationAsset.symbol,
    currencyKey,
  );
  const usableSelectedAssetPrice = pricesStale ? null : selectedAssetPrice;
  const usableDestinationAssetPrice = pricesStale
    ? null
    : selectedDestinationAssetPrice;
  const parsedTradeAmount = Number(tradeAmount);
  const tradeEstimate =
    Number.isFinite(usableSelectedAssetPrice) &&
    Number.isFinite(parsedTradeAmount) &&
    parsedTradeAmount > 0
      ? usableSelectedAssetPrice * parsedTradeAmount
      : null;
  const conversionEstimate = getConversionEstimate(
    tradeAmount,
    usableSelectedAssetPrice,
    usableDestinationAssetPrice,
  );
  const transactionTypes = [
    ...new Set([
      ...KNOWN_TRANSACTION_TYPES,
      ...transactions.map((transaction) => transaction.type).filter(Boolean),
    ]),
  ].sort((left, right) => left.localeCompare(right));
  const visibleTransactions = filterTransactionsByType(
    transactions,
    transactionTypeFilter,
  );
  const depositAssetOptions = Object.keys(WITHDRAWAL_NETWORKS);
  const depositNetworkOptions = WITHDRAWAL_NETWORKS[depositAsset] || [];
  const depositAssetPrecision = getDepositAssetPrecision(
    depositAsset,
    depositNetwork,
  );
  const depositFeeDetails =
    depositAssetPrecision === null
      ? null
      : getDepositFeeDetails(
          depositAmount,
          depositFeePercent,
          depositAssetPrecision,
        );
  const displayDepositAmountDetails =
    depositAmountDenomination === "display"
      ? getDisplayDepositFeeDetails(
          depositDisplayAmount,
          depositFeePercent,
        )
      : null;
  const depositFeeDisplayAmountUnrounded =
    depositFeeDetails &&
    convertAmountDenomination(
      depositFeeDetails.feeAmount,
      "asset",
      "display",
      getCryptoPrice(cryptoPrices, depositAsset, currencyKey),
    );
  const depositFeeDisplayAmount = Number.isFinite(
    depositFeeDisplayAmountUnrounded,
  )
    ? Number(depositFeeDisplayAmountUnrounded.toFixed(2))
    : null;
  const displayDepositFeeDetails =
    depositAmountDenomination === "display"
      ? depositFeeDetails &&
        displayDepositAmountDetails &&
        Number.isFinite(depositFeeDisplayAmount)
        ? {
            grossAmount: displayDepositAmountDetails.grossAmount,
            feeAmount: depositFeeDisplayAmount,
            netAmount: Number(
              (
                displayDepositAmountDetails.grossAmount -
                depositFeeDisplayAmount
              ).toFixed(2),
            ),
          }
        : null
      : depositFeeDetails
        ? {
            grossAmount:
              convertAmountDenomination(
                depositFeeDetails.grossAmount,
                "asset",
                "display",
                getCryptoPrice(cryptoPrices, depositAsset, currencyKey),
              ) ?? null,
            feeAmount: depositFeeDisplayAmount ?? null,
            netAmount:
              convertAmountDenomination(
                depositFeeDetails.netAmount,
                "asset",
                "display",
                getCryptoPrice(cryptoPrices, depositAsset, currencyKey),
              ) ?? null,
          }
        : null;
  const withdrawalFeeDetails = getWithdrawalFeeDetails(withdrawAmount);
  const withdrawalNetworkOptions = WITHDRAWAL_NETWORKS[withdrawMethod] || [];

  const openTradePreview = () => {
    navigateToTab("trade-estimator");
  };

  const handleConverterSubmit = async () => {
    if (!user?.id || converterSubmitting || !converterQuote) return;
    if (isConverterQuoteExpired(converterQuote)) {
      setConverterQuoteError("The quote expired. Refresh it before confirming.");
      setConverterQuoteRefreshKey((key) => key + 1);
      setConverterConfirmationOpen(false);
      return;
    }

    const signature = `${converterFromAsset}:${converterToAsset}:${converterAmount}`;
    if (!converterRequestIdRef.current || converterRequestIdRef.current.signature !== signature) {
      if (!globalThis.crypto?.randomUUID) {
        setConverterQuoteError("Secure request IDs are unavailable in this browser.");
        return;
      }
      converterRequestIdRef.current = {
        signature,
        id: globalThis.crypto.randomUUID(),
      };
    }

    setConverterSubmitting(true);
    setConverterQuoteError("");
    setConverterMessage("");
    try {
      const {
        data: { session },
        error: sessionError,
      } = await requireSupabaseClient().auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("Sign in to complete a conversion.");

      const response = await fetch("/api/converter", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          fromAsset: converterFromAsset,
          toAsset: converterToAsset,
          amount: Number(converterAmount),
          requestId: converterRequestIdRef.current.id,
          confirmedQuote: converterQuote,
        }),
      });
      const result = await response.json();
      if (!response.ok || result?.success !== true) {
        if (response.status === 409) {
          setConverterQuote(null);
          setConverterQuoteRefreshKey((key) => key + 1);
        }
        throw new Error(result?.error || "Conversion could not be completed.");
      }

      converterRequestIdRef.current = null;
      setConverterConfirmationOpen(false);
      setConverterMessage(
        `${formatAssetAmount(result.from_amount)} ${result.from_asset} converted to ${formatAssetAmount(result.net_amount)} ${result.to_asset}.`,
      );
      setConverterAmount("");

      let refreshWarning = false;
      try {
        setWalletBalances(await loadWalletBalances(user.id));
      } catch (error) {
        console.error("Converted wallet balance refresh error:", error);
        refreshWarning = true;
      }
      try {
        const page = await loadTransactionPage(user.id, null, transactionTypeFilter);
        if (page.error) throw page.error;
        setTransactions(page.data || []);
        setTransactionsHaveMore(page.hasMore);
        setTransactionCursor(page.nextCursor);
      } catch (error) {
        console.error("Converted transaction refresh error:", error);
        refreshWarning = true;
      }
      if (refreshWarning) {
        setConverterMessage((message) =>
          `${message} The conversion completed, but some displayed account data could not refresh; reload or retry.`,
        );
      }
    } catch (error) {
      console.error("Internal conversion request error:", error);
      setConverterQuoteError(
        error?.message || "Conversion could not be completed.",
      );
    } finally {
      setConverterSubmitting(false);
    }
  };

  const handleExportPortfolioCsv = () => {
    setCsvExportError("");
    try {
      const exportedAt = new Date().toISOString();
      downloadCsv(
        "coinmaster-portfolio.csv",
        [
          "asset",
          "quantity",
          "unit_price",
          "value",
          "valuation_currency",
          "allocation_percent",
          "cost_basis_usd",
          "unrealized_pnl_usd",
          "basis_known",
          "exported_at",
        ],
        pricedPortfolioAssets.map((asset) => {
          const accounting = portfolioData?.holdings?.find(
            (holding) => holding.asset === asset.asset,
          );
          return [
            asset.asset,
            asset.balance,
            asset.price ?? "",
            asset.value ?? "",
            asset.price === undefined ? "" : displayCurrency,
            asset.allocation ?? "",
            accounting?.basis_known
              ? accounting.cost_basis_usd ?? ""
              : "",
            accounting?.unrealized_pnl_usd ?? "",
            accounting?.basis_known ?? false,
            exportedAt,
          ];
        }),
      );
    } catch (error) {
      console.error("Portfolio CSV export error:", error);
      setCsvExportError("Could not export the portfolio CSV.");
    }
  };

  const handleExportPortfolioHistoryCsv = () => {
    setCsvExportError("");
    try {
      downloadCsv(
        "coinmaster-portfolio-history.csv",
        [
          "snapshot_at",
          "total_value_usd",
          "cost_basis_usd",
          "unrealized_pnl_usd",
          "realized_pnl_usd",
          "pricing_complete",
          "basis_complete",
        ],
        (portfolioData?.history || []).map((snapshot) => [
          snapshot.snapshot_at,
          snapshot.total_value_usd ?? "",
          snapshot.cost_basis_usd ?? "",
          snapshot.unrealized_pnl_usd ?? "",
          snapshot.realized_pnl_usd ?? "",
          snapshot.pricing_complete,
          snapshot.basis_complete,
        ]),
      );
    } catch (error) {
      console.error("Portfolio history CSV export error:", error);
      setCsvExportError("Could not export portfolio performance history.");
    }
  };

  const handlePortfolioBasisSubmit = async (event, asset) => {
    event.preventDefault();
    const wallet = walletBalances.find((item) => item.asset === asset);
    const totalCost = portfolioBasisDrafts[asset]?.trim();
    if (!user?.id || !wallet || !totalCost || !/^\d+(?:\.\d+)?$/.test(totalCost)) {
      setPortfolioError("Enter a valid total cost basis in USD.");
      return;
    }
    if (!Number.isFinite(Number(totalCost)) || Number(totalCost) < 0) {
      setPortfolioError("Enter a valid non-negative total cost basis in USD.");
      return;
    }

    setPortfolioBasisSavingAsset(asset);
    setPortfolioError("");
    setPortfolioBasisMessage("");
    try {
      const { error } = await requireSupabaseClient().rpc(
        "set_portfolio_asset_basis",
        {
          p_asset: asset,
          p_quantity: String(wallet.balance),
          p_cost_basis_usd: totalCost,
        },
      );
      if (error) throw error;
      setPortfolioBasisDrafts((drafts) => ({ ...drafts, [asset]: "" }));
      setPortfolioBasisMessage(
        `${asset} cost basis saved. Future conversions will update its average-cost basis automatically.`,
      );
      setPortfolioRefreshKey((key) => key + 1);
    } catch (error) {
      console.error("Portfolio cost basis update error:", error);
      setPortfolioError(
        error?.message || "Could not save this asset's cost basis.",
      );
    } finally {
      setPortfolioBasisSavingAsset(null);
    }
  };

  const handleExportTransactionsCsv = () => {
    setCsvExportError("");
    try {
      downloadCsv(
        "coinmaster-transactions-loaded.csv",
        [
          "transaction_id",
          "type",
          "status",
          "asset",
          "amount",
          "from_asset",
          "from_amount",
          "gross_amount",
          "fee_amount",
          "net_amount",
          "quote_updated_at",
          "created_at",
        ],
        transactions.map((transaction) => [
          transaction.id,
          transaction.type,
          transaction.status,
          transaction.currency,
          transaction.amount,
          transaction.from_asset ?? "",
          transaction.from_amount ?? "",
          transaction.gross_amount ?? "",
          transaction.fee_amount ?? "",
          transaction.net_amount ?? "",
          transaction.quote_updated_at ?? "",
          transaction.created_at,
        ]),
      );
    } catch (error) {
      console.error("Transaction CSV export error:", error);
      setCsvExportError("Could not export the loaded transactions CSV.");
    }
  };

  const navigateToTab = (tab) => {
    if (!APP_SECTION_IDS.includes(tab)) return;
    if (tab === "backend" && !isAdmin) return;

    if (tab !== "transactions" && transactionTypeFilter !== "all") {
      setTransactionTypeFilter("all");
    }
    setActiveTab(tab);
    if (!user?.id) return;

    try {
      globalThis.localStorage.setItem(
        `${ACTIVE_TAB_STORAGE_KEY}.${user.id}`,
        tab,
      );
      setNavigationPreferenceError("");
    } catch (err) {
      console.error("App section preference save error:", err);
      setNavigationPreferenceError(
        "Your current app section could not be saved for the next visit.",
      );
    }
  };

  const saveWatchlistPreferences = async (symbols, alerts) => {
    const userId = user?.id;
    if (
      !userId ||
      watchlistOwnerId !== userId ||
      watchlistOwnerRef.current !== userId ||
      watchlistSavingRef.current
    )
      return false;

    const pendingSave = { userId, watchlist: symbols, alerts };
    pendingWatchlistSaveRef.current = pendingSave;
    setWatchlistSavePending(true);
    watchlistSavingRef.current = true;
    watchlistSavingOwnerRef.current = userId;
    setWatchlistSaving(true);

    try {
      await saveWatchlistPreferencesToSupabase(userId, {
        watchlist: symbols,
        alerts,
      });

      if (
        currentUserIdRef.current !== userId ||
        watchlistOwnerRef.current !== userId
      )
        return false;

      watchlistSymbolsRef.current = symbols;
      priceAlertsRef.current = alerts;
      setWatchlistSymbols(symbols);
      setPriceAlerts(alerts);
      pendingWatchlistSaveRef.current = null;
      setWatchlistSavePending(false);
      setWatchlistError("");
      return true;
    } catch (err) {
      if (currentUserIdRef.current === userId) {
        console.error("Watchlist preferences save error:", err);
        setWatchlistError(
          "Could not save your watchlist or alert. Your previous saved settings are unchanged; retry to save this change.",
        );
      }
      return false;
    } finally {
      if (watchlistSavingOwnerRef.current === userId) {
        watchlistSavingRef.current = false;
        watchlistSavingOwnerRef.current = null;
      }
      if (currentUserIdRef.current === userId && !watchlistSavingRef.current) {
        setWatchlistSaving(false);
      }
    }
  };

  const retryWatchlistSave = () => {
    const pendingSave = pendingWatchlistSaveRef.current;
    if (!pendingSave || pendingSave.userId !== user?.id) return;

    saveWatchlistPreferences(pendingSave.watchlist, pendingSave.alerts);
  };

  const retryWatchlistLoad = () => {
    setWatchlistError("");
    setWatchlistLoading(true);
    setWatchlistRetryKey((key) => key + 1);
  };

  const toggleWatchlistAsset = async (symbol) => {
    if (!user?.id || watchlistOwnerId !== user.id) return;

    const nextSymbols = watchlistSymbols.includes(symbol)
      ? watchlistSymbols.filter((currentSymbol) => currentSymbol !== symbol)
      : [...watchlistSymbols, symbol];
    await saveWatchlistPreferences(nextSymbols, priceAlerts);
  };

  const handleEnableMarketAlertPush = async () => {
    setPushSubscriptionError("");
    const applicationServerKey =
      process.env.NEXT_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY;
    if (
      !user?.id ||
      !applicationServerKey ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in globalThis) ||
      !("Notification" in globalThis)
    ) {
      setPushSubscriptionError(
        "Push notifications are not configured or supported in this browser.",
      );
      return;
    }

    setPushSubscriptionSaving(true);
    try {
      let permission = Notification.permission;
      if (permission === "default") {
        permission = await Notification.requestPermission();
      }
      if (permission !== "granted") {
        throw new Error("Allow notifications in your browser to enable push alerts.");
      }

      const registration = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none",
      });
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeBase64Url(applicationServerKey),
        });
      }
      const serialized = subscription.toJSON();
      if (
        !serialized.endpoint ||
        !serialized.keys?.p256dh ||
        !serialized.keys?.auth
      ) {
        throw new Error("The browser returned an incomplete push subscription.");
      }

      const { error } = await requireSupabaseClient()
        .from("market_alert_push_subscriptions")
        .upsert({
          user_id: user.id,
          endpoint: serialized.endpoint,
          p256dh: serialized.keys.p256dh,
          auth: serialized.keys.auth,
          updated_at: new Date().toISOString(),
        }, { onConflict: "endpoint" });
      if (error) throw error;

      const { data: subscriptions, error: countError } =
        await requireSupabaseClient()
          .from("market_alert_push_subscriptions")
          .select("id")
          .eq("user_id", user.id);
      if (countError) throw countError;
      setPushSubscriptionCount(subscriptions?.length || 0);
      setPushThisDeviceEnabled(true);
    } catch (error) {
      console.error("Market alert push subscription error:", error);
      setPushSubscriptionError(
        error?.message || "Push notifications could not be enabled.",
      );
    } finally {
      setPushSubscriptionSaving(false);
    }
  };

  const handleDisableMarketAlertPush = async () => {
    setPushSubscriptionError("");
    setPushSubscriptionSaving(true);
    try {
      const registration = await navigator.serviceWorker?.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        const { error } = await requireSupabaseClient()
          .from("market_alert_push_subscriptions")
          .delete()
          .eq("user_id", user.id)
          .eq("endpoint", subscription.endpoint);
        if (error) throw error;
        await subscription.unsubscribe();
      }
      const { data, error } = await requireSupabaseClient()
        .from("market_alert_push_subscriptions")
        .select("id")
        .eq("user_id", user.id);
      if (error) throw error;
      setPushSubscriptionCount(data?.length || 0);
      setPushThisDeviceEnabled(false);
    } catch (error) {
      console.error("Market alert push unsubscribe error:", error);
      setPushSubscriptionError(
        error?.message || "Push notifications could not be disabled.",
      );
    } finally {
      setPushSubscriptionSaving(false);
    }
  };

  const handlePriceAlertSubmit = async (event) => {
    event.preventDefault();
    if (!user?.id || watchlistOwnerId !== user.id) return;
    if (!priceCurrencyCodes.includes(displayCurrency)) return;

    const threshold = Number(alertThreshold);
    if (!Number.isFinite(threshold) || threshold <= 0) {
      setWatchlistError("Enter a price threshold greater than zero.");
      return;
    }
    if (alertSendPush && pushSubscriptionCount === 0) {
      setWatchlistError("Enable push notifications on a device before creating a push alert.");
      return;
    }

    try {
      const id = globalThis.crypto.randomUUID();
      const nextAlerts = [
        ...priceAlerts,
        {
          id,
          symbol: alertAssetSymbol,
          condition: alertCondition,
          currency: displayCurrency,
          threshold,
          triggeredAt: null,
          triggeredPrice: null,
          pushEnabled: alertSendPush,
        },
      ];
      if (await saveWatchlistPreferences(watchlistSymbols, nextAlerts)) {
        setAlertThreshold("");
        setAlertSendPush(false);
      }
    } catch (err) {
      console.error("Price alert creation error:", err);
      setWatchlistError("A price alert could not be created in this browser.");
    }
  };

  const removePriceAlert = async (alertId) => {
    if (!user?.id || watchlistOwnerId !== user.id) return;

    const nextAlerts = priceAlerts.filter((alert) => alert.id !== alertId);
    await saveWatchlistPreferences(watchlistSymbols, nextAlerts);
  };

  const togglePriceAlertPush = async (alertId, enabled) => {
    if (enabled && pushSubscriptionCount === 0) return;
    const nextAlerts = priceAlerts.map((alert) =>
      alert.id === alertId ? { ...alert, pushEnabled: enabled } : alert,
    );
    await saveWatchlistPreferences(watchlistSymbols, nextAlerts);
  };

  if (userLoading) {
    return (
      <div
        className="min-h-screen bg-[#0d0e12] text-zinc-100 flex items-center justify-center p-4"
        role="status"
        aria-live="polite"
      >
        <p className="text-sm text-zinc-400">{tx("Restoring your session…")}</p>
      </div>
    );
  }

  if (authSessionError) {
    return (
      <div className="min-h-screen bg-[#0d0e12] text-zinc-100 flex items-center justify-center p-4">
        <div className="bg-[#12141a] border border-zinc-800/80 rounded-2xl p-6 sm:p-8 max-w-md w-full space-y-4 text-center shadow-2xl">
          <h1 className="text-lg font-bold">{tx("Session unavailable")}</h1>
          <p className="text-sm text-rose-300" role="alert">
            {tx(authSessionError)}
          </p>
          <button
            type="button"
            onClick={() => {
              setUserLoading(true);
              setAuthSessionError("");
              restoreAuthSession();
            }}
            className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl text-sm transition"
          >
            {tx("Try again")}
          </button>
        </div>
      </div>
    );
  }

  if (!user && onboardingStage === "landing") {
    return (
      <LandingPage
        country={selectedCountry}
        language={selectedLanguage}
        selectedPlan={selectedPlan}
        onCountryChange={(country) =>
          updateLandingPreference("country", country)
        }
        onLanguageChange={(language) =>
          updateLandingPreference("language", language)
        }
        preferenceError={landingPreferenceError}
        onLogin={() => {
          setAuthMode("login");
          setAuthError("");
          setOnboardingStage("auth");
        }}
        onSignup={(planKey) => {
          if (planKey) {
            try {
              selectedPlanStore.select(planKey);
              setLandingPreferenceError("");
            } catch (err) {
              console.error("Selected plan save error:", err);
              setLandingPreferenceError(
                "Your selection applies for this visit but could not be saved.",
              );
            }
          }
          setAuthMode("signup");
          setAuthError("");
          setOnboardingStage("country-lang");
        }}
      />
    );
  }

  // ==========================================
  // ONBOARDING STAGE 1: COUNTRY & TRANSLATION
  // ==========================================
  if (!user && onboardingStage === "country-lang") {
    return (
      <div className="min-h-screen bg-[#0d0e12] text-zinc-100 flex items-center justify-center p-4 font-sans">
        <div className="bg-[#12141a] border border-zinc-800/80 rounded-2xl p-6 sm:p-8 max-w-md w-full space-y-6 shadow-2xl">
          <div className="text-center space-y-2">
            <button
              type="button"
              onClick={() => setOnboardingStage("landing")}
              aria-label={tx("CoinMaster home")}
              className="w-12 h-12 rounded-xl bg-blue-600 flex items-center justify-center font-bold text-white shadow-lg shadow-blue-500/20 mx-auto text-lg"
            >
              {tx("CM")}
            </button>

            <h1 className="text-xl font-bold tracking-tight">
              {tx("Welcome to Coin Master")}
            </h1>

            <p className="text-xs text-zinc-400">
              {tx("Select your country and preferred language to continue")}
            </p>
            {selectedPlan && (
              <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 px-4 py-3 text-left">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-blue-300">
                  {tx("Selected plan")}
                </p>
                <p className="mt-1 text-xs text-zinc-200">
                  {tx(selectedPlan[0].toUpperCase() + selectedPlan.slice(1))}
                  {" · "}
                  {formatCurrency(PLAN_PRICES[selectedPlan], "USD")}
                  {" / "}
                  {tx("Monthly")}
                </p>
              </div>
            )}
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="onboarding-country"
                  className="flex items-center space-x-1.5 text-[10px] text-zinc-400 font-bold uppercase tracking-wider mb-1"
                >
                  <Globe className="w-3.5 h-3.5 text-blue-500" />
                  <span>{tx("Select Country")}</span>
                </label>

                <select
                  id="onboarding-country"
                  value={selectedCountry}
                  onChange={(e) => void updateLandingPreference("country", e.target.value)}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                >
                  <option value="">{tx("Select country")}</option>
                  {COUNTRY_OPTIONS.map(({ code, name }) => (
                    <option key={code} value={code}>
                      {tx(name)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="onboarding-language"
                  className="flex items-center space-x-1.5 text-[10px] text-zinc-400 font-bold uppercase tracking-wider mb-1"
                >
                  <Languages className="w-3.5 h-3.5 text-blue-500" />
                  <span>{tx("Language Translation Preference")}</span>
                </label>

                <select
                  id="onboarding-language"
                  value={selectedLanguage}
                  onChange={(e) => void updateLandingPreference("language", e.target.value)}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                >
                  <option value="English">{tx("English")}</option>
                  <option value="French">{tx("French (Français)")}</option>
                  <option value="Spanish">{tx("Spanish (Español)")}</option>
                  <option value="Portuguese">
                    {tx("Portuguese (Português)")}
                  </option>
                  <option value="German">{tx("German (Deutsch)")}</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="onboarding-currency"
                  className="flex items-center space-x-1.5 text-[10px] text-zinc-400 font-bold uppercase tracking-wider mb-1"
                >
                  <span>{tx("Display currency")}</span>
                </label>
                <select
                  id="onboarding-currency"
                  value={selectedCurrency}
                  onChange={(event) => void updateLandingPreference("currency", event.target.value)}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                >
                  {DISPLAY_CURRENCY_OPTIONS.map((currency) => (
                    <option key={currency.code} value={currency.code}>
                      {currency.code} — {currency.name}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (authMode === "signup" && !selectedCountry) {
                    setLandingPreferenceError(
                      "Choose your country to continue registration.",
                    );
                    return;
                  }
                  setLandingPreferenceError("");
                  setOnboardingStage("auth");
                }}
                className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl text-xs transition shadow-lg shadow-blue-600/20"
              >
                {tx("Continue")}
                <ArrowRight className="inline ml-2 w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode("login");
                  setAuthError("");
                  setOnboardingStage("auth");
                }}
                className="w-full rounded-xl border border-zinc-800 py-3 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
              >
                {tx("Already have an account? Sign in")}
              </button>
              <button
                type="button"
                onClick={() => setOnboardingStage("landing")}
                className="block mx-auto text-xs text-blue-400 hover:text-blue-300 transition"
              >
                {tx("Back to Home")}
              </button>
              <p className="text-center text-[10px] leading-5 text-zinc-500">
                {tx(
                  "Your country, language, and currency preferences are saved with your account after registration.",
                )}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==========================================
  // ONBOARDING STAGE 2: STANDALONE SIGN IN / SIGN UP
  // ==========================================
  if (
    isPasswordReset ||
    (authMode === "signup" && authSuccess && user) ||
    (!user && onboardingStage === "auth")
  ) {
    return (
      <div className="min-h-screen bg-[#0d0e12] text-zinc-100 flex items-center justify-center p-4 font-sans">
        <div className="bg-[#12141a] border border-zinc-800/80 rounded-2xl p-6 sm:p-8 max-w-md w-full space-y-6 shadow-2xl">
          <div className="text-center space-y-2">
            <button
              type="button"
              onClick={() => setOnboardingStage("landing")}
              aria-label={tx("CoinMaster home")}
              className="w-12 h-12 rounded-xl bg-blue-600 flex items-center justify-center font-bold text-white shadow-lg shadow-blue-500/20 mx-auto text-lg"
            >
              {tx("CM")}
            </button>

            <h1 className="text-xl font-bold tracking-tight">
              {authMode === "recovery"
                ? tx("Reset your password")
                : isPasswordReset
                  ? tx("Choose a new password")
                  : authMode === "login"
                    ? tx("Sign In to Coin Master")
                    : tx("Create Account")}
            </h1>

            <p className="text-xs text-zinc-400">
              {tx("Region:")}{" "}
              <span className="text-blue-400 font-medium">
                {tx(getCountryName(selectedCountry) || "Not selected")}
              </span>
              {tx(" | Lang: ")}
              <span className="text-blue-400 font-medium">
                {LANDING_LANGUAGES.find(
                  (item) => item.value === selectedLanguage,
                )?.label || selectedLanguage}
              </span>
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-300 text-xs text-center"
            >
              {tx(authError)}
            </div>
          )}
          {authSuccess && (
            <div
              role="status"
              className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-300 text-xs text-center"
            >
              {tx(authSuccess)}
            </div>
          )}

          {isPasswordReset && authSuccess ? (
            <button
              type="button"
              onClick={returnFromPasswordReset}
              className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl text-xs transition"
            >
              {tx(user ? "Continue to CoinMaster" : "Return to sign in")}
            </button>
          ) : isPasswordReset ? (
            <form onSubmit={handlePasswordResetSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="auth-new-password"
                  className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider"
                >
                  {tx("New password")}
                </label>
                <input
                  id="auth-new-password"
                  type="password"
                  required
                  autoComplete="new-password"
                  value={authPassword}
                  onChange={(event) => setAuthPassword(event.target.value)}
                  className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                />
              </div>
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider"
                >
                  {tx("Confirm new password")}
                </label>
                <input
                  id="auth-confirm-password"
                  type="password"
                  required
                  autoComplete="new-password"
                  value={authPasswordConfirmation}
                  onChange={(event) =>
                    setAuthPasswordConfirmation(event.target.value)
                  }
                  className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                />
              </div>
              <button
                type="submit"
                disabled={authLoading}
                className="w-full bg-blue-600 hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60 text-white font-bold py-3 rounded-xl text-xs transition"
              >
                {tx(authLoading ? "Updating password…" : "Update password")}
              </button>
              {authError && (
                <button
                  type="button"
                  onClick={beginPasswordRecovery}
                  className="block mx-auto text-xs text-blue-400 hover:text-blue-300 transition"
                >
                  {tx("Request a new reset link")}
                </button>
              )}
            </form>
          ) : authMode === "recovery" ? (
            <form onSubmit={handlePasswordRecoverySubmit} className="space-y-4">
              <p className="text-xs leading-5 text-zinc-400">
                {tx("Enter the email address associated with your account.")}
              </p>
              <div>
                <label
                  htmlFor="auth-recovery-email"
                  className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider"
                >
                  {tx("Email Address")}
                </label>
                <input
                  id="auth-recovery-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={authEmail}
                  onChange={(event) => setAuthEmail(event.target.value)}
                  placeholder={tx("name@example.com")}
                  className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                />
              </div>
              <button
                type="submit"
                disabled={authLoading}
                className="w-full bg-blue-600 hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60 text-white font-bold py-3 rounded-xl text-xs transition"
              >
                {tx(authLoading ? "Sending…" : "Send reset link")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode("login");
                  setAuthError("");
                  setAuthSuccess("");
                }}
                className="block mx-auto text-xs text-blue-400 hover:text-blue-300 transition"
              >
                {tx("Back to sign in")}
              </button>
            </form>
          ) : authSuccess && user ? (
            <button
              type="button"
              onClick={returnFromPasswordReset}
              className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl text-xs transition"
            >
              {tx("Continue to CoinMaster")}
            </button>
          ) : (
            <form onSubmit={handleAuthSubmit} className="space-y-4">
              {authMode === "signup" && (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="auth-first-name"
                        className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider"
                      >
                        {tx("First name")}
                      </label>
                      <input
                        id="auth-first-name"
                        type="text"
                        required
                        maxLength={80}
                        autoComplete="given-name"
                        value={authFirstName}
                        onChange={(event) => setAuthFirstName(event.target.value)}
                        className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="auth-last-name"
                        className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider"
                      >
                        {tx("Last name")}
                      </label>
                      <input
                        id="auth-last-name"
                        type="text"
                        required
                        maxLength={80}
                        autoComplete="family-name"
                        value={authLastName}
                        onChange={(event) => setAuthLastName(event.target.value)}
                        className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="auth-username"
                      className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider"
                    >
                      {tx("Username")}
                    </label>
                    <input
                      id="auth-username"
                      type="text"
                      required
                      minLength={3}
                      maxLength={30}
                      pattern="[A-Za-z0-9_]{3,30}"
                      autoComplete="username"
                      value={authUsername}
                      onChange={(event) => setAuthUsername(event.target.value)}
                      className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="auth-date-of-birth"
                      className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider"
                    >
                      {tx("Date of birth")}
                    </label>
                    <input
                      id="auth-date-of-birth"
                      type="date"
                      required
                      max={getDateInputToday()}
                      autoComplete="bday"
                      value={authDateOfBirth}
                      onChange={(event) => setAuthDateOfBirth(event.target.value)}
                      className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                    />
                  </div>
                </>
              )}
              <div>
                <label
                  htmlFor="auth-email"
                  className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider"
                >
                  {tx("Email Address")}
                </label>

                <input
                  id="auth-email"
                  type="email"
                  required
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder={tx("name@example.com")}
                  className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                />
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider"
                >
                  {tx("Password")}
                </label>

                <input
                  id="auth-password"
                  type="password"
                  required
                  autoComplete={
                    authMode === "login" ? "current-password" : "new-password"
                  }
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder={tx("••••••••")}
                  className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                />
              </div>
              {authMode === "signup" && (
                <div>
                  <label
                    htmlFor="auth-signup-confirm-password"
                    className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider"
                  >
                    {tx("Confirm password")}
                  </label>
                  <input
                    id="auth-signup-confirm-password"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={authPasswordConfirmation}
                    onChange={(event) =>
                      setAuthPasswordConfirmation(event.target.value)
                    }
                    className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500 transition"
                  />
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setOnboardingStage("country-lang")}
                  className="w-1/3 bg-zinc-900 border border-zinc-800 text-zinc-300 font-medium py-3 rounded-xl hover:bg-zinc-800 transition text-xs"
                >
                  {tx("Back")}
                </button>

                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-2/3 bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl transition shadow-lg shadow-blue-500/20 text-xs"
                >
                  {tx(
                    authLoading
                      ? "Please wait…"
                      : authMode === "login"
                        ? "Sign In"
                        : "Sign Up",
                  )}
                </button>
              </div>
            </form>
          )}

          {!["recovery", "reset"].includes(authMode) &&
            !(authSuccess && user) && (
              <div className="space-y-3 text-center pt-2">
                {authMode === "login" && (
                  <button
                    type="button"
                    onClick={beginPasswordRecovery}
                    className="block mx-auto text-xs text-blue-400 hover:text-blue-300 transition"
                  >
                    {tx("Forgot password?")}
                  </button>
                )}
                {canResendConfirmation && (
                  <button
                    type="button"
                    onClick={handleResendConfirmation}
                    disabled={authLoading || !authEmail.trim()}
                    className="block mx-auto text-xs text-blue-400 hover:text-blue-300 disabled:cursor-not-allowed disabled:opacity-50 transition"
                  >
                    {tx(authLoading ? "Sending…" : "Resend confirmation email")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode(authMode === "login" ? "signup" : "login");
                    setAuthError("");
                    setAuthSuccess("");
                  }}
                  className="text-xs text-zinc-400 hover:text-blue-400 transition"
                >
                  {authMode === "login"
                    ? tx("Don't have an account? Sign Up")
                    : tx("Already have an account? Sign In")}
                </button>
              </div>
            )}
          <button
            type="button"
            onClick={() => {
              setAuthError("");
              setAuthSuccess("");
              setAuthMode("login");
              setOnboardingStage("landing");
            }}
            className="block mx-auto text-xs text-blue-400 hover:text-blue-300 transition"
          >
            {tx("Back to Home")}
          </button>
        </div>
      </div>
    );
  }

  // ==========================================
  // STAGE 3: MAIN APP DASHBOARD & WALLET HUB
  // ==========================================
  return (
    <div className="min-h-screen bg-[#0d0e12] text-zinc-100 flex flex-col font-sans antialiased">
      <a
        href="#main-content"
        className="sr-only z-[100] rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        {tx("Skip to main content")}
      </a>
      {/* SCROLLING TICKER TAPE */}
      <div className="w-full bg-[#12141a] border-b border-zinc-800/80 overflow-hidden py-2 select-none">
        <div className="flex w-max animate-marquee space-x-6 px-4">
          {[...marketTickers, ...marketTickers].map((item, idx) => (
            <div
              key={idx}
              className="flex items-center space-x-3 bg-zinc-900/60 border border-zinc-800/60 px-3 py-1.5 rounded-lg text-xs hover:border-zinc-700 transition"
            >
              <span className="font-semibold text-zinc-200">{item.symbol}</span>

              <span className="text-zinc-400">
                {Number.isFinite(item.price)
                  ? formatCurrency(item.price, displayCurrency)
                  : tx("Price unavailable")}
              </span>

              <span
                className={`font-mono ${
                  item.positive ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {item.change}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* HEADER BAR */}
      <header className="h-16 bg-[#12141a] border-b border-zinc-800/80 px-4 md:px-6 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center space-x-3">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((isOpen) => !isOpen)}
            aria-label={
              mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"
            }
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation-drawer"
            className="md:hidden p-2 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800"
          >
            {mobileMenuOpen ? (
              <X className="w-5 h-5" />
            ) : (
              <Menu className="w-5 h-5" />
            )}
          </button>

          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center font-bold text-white shadow-lg shadow-blue-500/20">
              {tx("CM")}
            </div>

            <span className="font-bold text-lg tracking-tight hidden sm:inline-block">
              {tx("Coin Master")}
            </span>
          </div>
        </div>

        <div className="flex items-center space-x-3">
          {/* Notifications Center */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setNotificationsOpen(!notificationsOpen)}
              aria-label={`Notifications${unreadNotificationCount ? ` (${unreadNotificationCount} unread)` : ""}`}
              aria-expanded={notificationsOpen}
              aria-controls="notifications-panel"
              className="relative p-2 text-zinc-400 hover:text-white bg-zinc-900 border border-zinc-800 rounded-xl hover:bg-zinc-800 transition"
            >
              <Bell className="w-5 h-5" />

              {unreadNotificationCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-4 rounded-full bg-blue-500 px-1 text-[9px] leading-4 text-white ring-2 ring-[#12141a]">
                  {unreadNotificationCount}
                </span>
              )}
            </button>

            {notificationsOpen && (
              <div
                id="notifications-panel"
                role="region"
                aria-label={tx("Notifications")}
                className="fixed right-4 top-16 mt-2 flex max-h-[70dvh] w-[calc(100vw-2rem)] max-w-[20rem] flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-[#161821] py-2 shadow-2xl z-50 md:absolute md:right-0 md:top-full md:w-80 md:max-w-none"
              >
                <div className="px-4 py-2 border-b border-zinc-800 flex justify-between items-center">
                  <span className="font-semibold text-sm">
                    {tx("Notifications")}
                  </span>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-zinc-800/60">
                  {notificationsLoading ? (
                    <div
                      className="p-4 text-xs text-zinc-500 text-center"
                      role="status"
                    >
                      {tx("Loading notifications…")}
                    </div>
                  ) : notificationsError ? (
                    <div
                      className="p-4 text-xs text-rose-300 text-center"
                      role="alert"
                    >
                      <p>{tx(notificationsError)}</p>
                      <button
                        type="button"
                        onClick={refreshAccountActivity}
                        className="mt-2 text-blue-400 hover:text-blue-300 underline"
                      >
                        {tx("Try again")}
                      </button>
                    </div>
                  ) : notifications.length === 0 ? (
                    <div className="p-4 text-xs text-zinc-500 text-center">
                      {tx("No notifications found")}
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <button
                        type="button"
                        key={n.id}
                        onClick={() => handleMarkNotificationRead(n.id)}
                        aria-label={`${tx("Mark as read")}: ${tx(n.title)}`}
                        className="block w-full break-words p-3 text-left text-xs transition hover:bg-zinc-800/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400"
                      >
                        <span className="block font-medium text-zinc-200">
                          {tx(n.title)}
                        </span>

                        <span className="mt-0.5 block break-words text-zinc-400">
                          {tx(n.message)}
                        </span>

                        <span className="mt-1 block text-[10px] text-zinc-500">
                          {formatDate(n.created_at)}
                        </span>
                        <span className="mt-2 block text-[10px] font-medium text-blue-400">
                          {tx("Mark as read")}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* User Profile Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setUserDropdownOpen(!userDropdownOpen)}
              aria-label={tx("User account menu")}
              aria-expanded={userDropdownOpen}
              aria-controls="user-account-menu"
              className="flex items-center space-x-2 bg-zinc-900 border border-zinc-800 hover:border-zinc-700 px-2.5 py-1.5 rounded-xl transition"
            >
              <div className="w-7 h-7 rounded-lg bg-blue-600/30 text-blue-400 border border-blue-500/30 font-bold text-xs flex items-center justify-center">
                {getUserInitials()}
              </div>
              <span className="text-xs font-medium max-w-[120px] truncate hidden sm:inline-block">
                {user?.email || "User"}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
            </button>

            {userDropdownOpen && (
              <div
                id="user-account-menu"
                className="absolute right-0 mt-2 w-64 bg-[#161821] border border-zinc-800 rounded-2xl shadow-2xl py-2 z-50 text-xs"
              >
                <div className="px-4 py-2.5 border-b border-zinc-800">
                  <p className="text-zinc-400">{tx("Signed in as")}</p>
                  <p className="font-medium text-zinc-100 truncate mt-0.5">
                    {user?.email}
                  </p>
                </div>
                <div className="py-1">
                  <button
                    onClick={() => {
                      navigateToTab("wallet");
                      setUserDropdownOpen(false);
                    }}
                    className="w-full text-left px-4 py-2 text-zinc-300 hover:bg-zinc-800/60 flex items-center space-x-2"
                  >
                    <Wallet className="w-4 h-4 text-zinc-400" />
                    <span>{tx("Wallet & Balance")}</span>
                  </button>
                  <button
                    onClick={handleSignOut}
                    className="w-full text-left px-4 py-2 text-rose-400 hover:bg-rose-500/10 flex items-center space-x-2"
                  >
                    <LogOut className="w-4 h-4 text-rose-400" />
                    <span>{tx("Sign Out")}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {landingPreferenceError && (
        <p className="px-4 py-2 text-xs text-amber-300" role="status">
          {tx(landingPreferenceError)}
        </p>
      )}
      {pricesStale && (
        <p
          className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200"
          role="status"
        >
          {tx("Price data is stale. Trade estimates are disabled until fresh prices are available.")}
          {pricesUpdatedAt
            ? ` ${tx("Last updated")} ${formatDateTime(pricesUpdatedAt)}.`
            : ""}
        </p>
      )}

      {mobileMenuOpen && (
        <>
          <button
            type="button"
            aria-label={tx("Close navigation menu")}
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-x-0 bottom-0 top-16 z-40 bg-black/60 md:hidden"
          />
          <aside
            id="mobile-navigation-drawer"
            ref={mobileNavigationRef}
            role="dialog"
            aria-modal="true"
            aria-label={tx("Mobile navigation")}
            className="fixed bottom-0 left-0 top-16 z-50 flex w-80 max-w-[85vw] flex-col border-r border-zinc-800 bg-[#12141a] shadow-2xl md:hidden"
          >
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-4">
              <h2 className="text-sm font-semibold">{tx("Navigation")}</h2>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label={tx("Close navigation menu")}
                className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav
              aria-label={tx("Mobile app sections")}
              className="flex-1 space-y-1 overflow-y-auto p-3"
            >
              {[
                { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
                { id: "wallet", label: "Wallet", icon: Wallet },
                { id: "markets", label: "Markets", icon: BarChart3 },
                {
                  id: "trade-estimator",
                  label: "Trade Estimator",
                  icon: LineChart,
                },
                { id: "converter", label: "Converter", icon: ArrowRight },
                { id: "bot-trading", label: "Bot Trading", icon: TrendingUp },
                { id: "market-alerts", label: "Market Alerts", icon: Bell },
                {
                  id: "watchlist",
                  label: "Watchlist",
                  icon: Star,
                },
                {
                  id: "transactions",
                  label: "Transactions",
                  icon: History,
                },
                { id: "portfolio", label: "Portfolio", icon: PieChart },
                { id: "settings", label: "Account Settings", icon: Settings },
                { id: "support", label: "Help & Support", icon: HelpCircle },
                ...(isAdmin
                  ? [{ id: "backend", label: "Backend", icon: Settings }]
                  : []),
              ].map((item) => {
                const IconComp = item.icon;
                const isActive = activeTab === item.id;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      navigateToTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium transition ${
                      isActive
                        ? "border border-blue-500/30 bg-blue-600/20 text-blue-300"
                        : "text-zinc-300 hover:bg-zinc-800/70 hover:text-white"
                    }`}
                  >
                    <IconComp className="h-5 w-5 shrink-0" />
                    <span>{tx(item.label)}</span>
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-zinc-800 p-3">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  handleSignOut();
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-rose-400 transition hover:bg-rose-500/10"
              >
                <LogOut className="h-5 w-5 shrink-0" />
                <span>{tx("Sign Out")}</span>
              </button>
            </div>
          </aside>
        </>
      )}

      {/* BODY LAYOUT */}
      <div className="min-w-0 flex-1 flex overflow-hidden">
        {/* DESKTOP SIDEBAR */}
        <aside
          className={`${
            sidebarCollapsed ? "w-20" : "w-64"
          } bg-[#12141a] border-r border-zinc-800/80 flex-col justify-between transition-all duration-200 hidden md:flex`}
        >
          <div className="p-4 space-y-6">
            <button
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="w-full flex items-center justify-end text-zinc-400 hover:text-white p-1"
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-5 h-5" />
              ) : (
                <ChevronLeft className="w-5 h-5" />
              )}
            </button>

            <nav className="space-y-6">
              <div>
                {!sidebarCollapsed && (
                  <p className="px-3 text-[10px] font-bold text-zinc-500 tracking-wider uppercase mb-2">
                    {tx("Main")}
                  </p>
                )}
                <div className="space-y-1">
                  <button
                    onClick={() => navigateToTab("dashboard")}
                    className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-xs transition ${
                      activeTab === "dashboard"
                        ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                        : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
                    }`}
                  >
                    <LayoutDashboard className="w-5 h-5 shrink-0" />
                    {!sidebarCollapsed && <span>{tx("Dashboard")}</span>}
                  </button>

                  <button
                    onClick={() => navigateToTab("wallet")}
                    className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-xs transition ${
                      activeTab === "wallet"
                        ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                        : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
                    }`}
                  >
                    <Wallet className="w-5 h-5 shrink-0" />
                    {!sidebarCollapsed && <span>{tx("Wallet")}</span>}
                  </button>
                </div>
              </div>

              {isAdmin && (
                <div>
                  {!sidebarCollapsed && (
                    <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                      {tx("Administration")}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => navigateToTab("backend")}
                    aria-current={activeTab === "backend" ? "page" : undefined}
                    className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-xs transition ${
                      activeTab === "backend"
                        ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                        : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
                    }`}
                  >
                    <Settings className="w-5 h-5 shrink-0" />
                    {!sidebarCollapsed && <span>{tx("Backend")}</span>}
                  </button>
                </div>
              )}

              <div>
                {!sidebarCollapsed && (
                  <p className="px-3 text-[10px] font-bold text-zinc-500 tracking-wider uppercase mb-2">
                    {tx("Trading & Investing")}
                  </p>
                )}
                <div className="space-y-1">
                  {[
                    { id: "markets", label: "Markets", icon: BarChart3 },
                    {
                      id: "trade-estimator",
                      label: "Trade Estimator",
                      icon: LineChart,
                    },
                    { id: "converter", label: "Converter", icon: ArrowRight },
                    {
                      id: "bot-trading",
                      label: "Bot Trading",
                      icon: TrendingUp,
                    },
                    {
                      id: "market-alerts",
                      label: "Market Alerts",
                      icon: Bell,
                    },
                    { id: "watchlist", label: "Watchlist", icon: Star },
                    {
                      id: "transactions",
                      label: "Transactions",
                      icon: History,
                    },
                  ].map((item) => {
                    const IconComp = item.icon;
                    return (
                      <button
                        key={item.id}
                        onClick={() => navigateToTab(item.id)}
                        className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-xs transition ${
                          activeTab === item.id
                            ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                            : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
                        }`}
                      >
                        <IconComp className="w-5 h-5 shrink-0" />
                        {!sidebarCollapsed && <span>{tx(item.label)}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                {!sidebarCollapsed && (
                  <p className="px-3 text-[10px] font-bold text-zinc-500 tracking-wider uppercase mb-2">
                    {tx("Account & Support")}
                  </p>
                )}
                <div className="space-y-1">
                  <button
                    onClick={() => navigateToTab("portfolio")}
                    className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-xs transition ${
                      activeTab === "portfolio"
                        ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                        : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
                    }`}
                  >
                    <PieChart className="w-5 h-5 shrink-0" />
                    {!sidebarCollapsed && <span>{tx("Portfolio")}</span>}
                  </button>

                  <button
                    onClick={() => navigateToTab("settings")}
                    className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-xs transition ${
                      activeTab === "settings"
                        ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                        : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
                    }`}
                  >
                    <Settings className="w-5 h-5 shrink-0" />
                    {!sidebarCollapsed && <span>{tx("Account Settings")}</span>}
                  </button>

                  <button
                    onClick={() => navigateToTab("support")}
                    className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-xs transition ${
                      activeTab === "support"
                        ? "bg-blue-600/20 text-blue-400 border border-blue-500/30"
                        : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/50"
                    }`}
                  >
                    <HelpCircle className="w-5 h-5 shrink-0" />
                    {!sidebarCollapsed && <span>{tx("Help & Support")}</span>}
                  </button>
                </div>
              </div>
            </nav>
          </div>

          <div className="p-4 border-t border-zinc-800/80">
            <button
              onClick={handleSignOut}
              className="w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl font-medium text-xs text-rose-400 hover:bg-rose-500/10 transition"
            >
              <LogOut className="w-5 h-5 shrink-0" />
              {!sidebarCollapsed && <span>{tx("Sign Out")}</span>}
            </button>
          </div>
        </aside>

        {/* MAIN CONTENT AREA */}
        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-3 sm:p-4 md:p-6 space-y-6"
        >
          {navigationPreferenceError && (
            <p
              className="mx-auto max-w-7xl text-xs text-amber-300"
              role="status"
            >
              {tx(navigationPreferenceError)}
            </p>
          )}
          {activeTab === "backend" && isAdmin && (
            <section className="mx-auto max-w-7xl space-y-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h1 className="text-xl font-bold">{tx("Backend")}</h1>
                  <p className="mt-1 text-xs text-zinc-400">
                    {tx("Financial request administration")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAdminSubscriptionLoading(true);
                    setAdminSubscriptionError("");
                    setBackendRefreshKey((key) => key + 1);
                    setAdminSubscriptionRefreshKey((key) => key + 1);
                  }}
                  disabled={
                    backendLoading ||
                    adminSubscriptionLoading ||
                    deviceActivityLoading
                  }
                  className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                >
                  {backendLoading ||
                  adminSubscriptionLoading ||
                  deviceActivityLoading
                    ? tx("Loading…")
                    : tx("Refresh Backend")}
                </button>
              </div>

              {backendError && (
                <p
                  className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-xs text-rose-200"
                  role="alert"
                >
                  {tx(backendError)}
                </p>
              )}
              {backendActionMessage && (
                <p
                  className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-3 text-xs text-blue-200"
                  role="status"
                >
                  {tx(backendActionMessage)}
                </p>
              )}

              <form
                onSubmit={handleSavePryConfig}
                className="space-y-4 rounded-2xl border border-violet-500/20 bg-[#12141a] p-5"
              >
                <div>
                  <h2 className="font-semibold">{tx("PRY price controls")}</h2>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                    {tx("Set the PRY price, movement mode, limits, speed, volatility, and pause state. Every save is checked by the admin-only database function and recorded in the audit log.")}
                  </p>
                </div>
                {pryConfigLoading && (
                  <p className="text-xs text-zinc-400" role="status">
                    {tx("Loading PRY controls…")}
                  </p>
                )}
                {pryConfigError && (
                  <p className="text-xs text-rose-300" role="alert">
                    {tx(pryConfigError)}
                  </p>
                )}
                {pryConfigMessage && (
                  <p className="text-xs text-emerald-300" role="status">
                    {tx(pryConfigMessage)}
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    ["current_price", "Current PRY price", "0.000000000001", "any"],
                    ["lower_limit", "Lower price limit", "0.000000000001", "any"],
                    ["upper_limit", "Upper price limit", "0.000000000001", "any"],
                    ["movement_speed", "Movement speed (%)", "0", "0.0001"],
                    ["volatility", "Volatility (%)", "0", "0.1"],
                  ].map(([field, label, min, step]) => (
                    <label key={field} className="space-y-1 text-xs text-zinc-400">
                      <span>{tx(label)}</span>
                      <input
                        type="number"
                        required
                        min={min}
                        max={field === "movement_speed" ? "5" : field === "volatility" ? "100" : undefined}
                        step={step}
                        value={pryConfig[field]}
                        disabled={pryConfigLoading || pryConfigSaving}
                        onChange={(event) => {
                          setPryConfig((current) => ({
                            ...current,
                            [field]: event.target.value,
                          }));
                          setPryConfigMessage("");
                        }}
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white disabled:opacity-50"
                      />
                    </label>
                  ))}
                  <label className="space-y-1 text-xs text-zinc-400">
                    <span>{tx("Price mode")}</span>
                    <select
                      value={pryConfig.price_mode}
                      disabled={pryConfigLoading || pryConfigSaving}
                      onChange={(event) =>
                        setPryConfig((current) => ({
                          ...current,
                          price_mode: event.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white disabled:opacity-50"
                    >
                      {["Rise", "Fall", "Still", "Auto"].map((mode) => (
                        <option key={mode} value={mode}>{tx(mode)}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="flex items-center gap-2 text-xs text-zinc-300">
                  <input
                    type="checkbox"
                    checked={pryConfig.paused}
                    disabled={pryConfigLoading || pryConfigSaving}
                    onChange={(event) =>
                      setPryConfig((current) => ({
                        ...current,
                        paused: event.target.checked,
                      }))
                    }
                    className="accent-violet-500"
                  />
                  {tx("Pause PRY price movement")}
                </label>
                <button
                  type="submit"
                  disabled={pryConfigLoading || pryConfigSaving}
                  className="rounded-lg bg-violet-500 px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {pryConfigSaving ? tx("Saving…") : tx("Save PRY controls")}
                </button>
                <p className="text-[10px] leading-relaxed text-zinc-500">
                  {tx("Automatic movement requires an external scheduler to call the protected PRY engine endpoint. No recurring scheduler is configured by this change.")}
                </p>
              </form>

              <nav
                aria-label={tx("Backend sections")}
                className="flex flex-wrap gap-2 rounded-2xl border border-zinc-800 bg-[#12141a] p-3"
              >
                {[
                  ["overview", "Overview"],
                  ["withdrawals", "Withdrawal Requests"],
                  ["deposits", "Deposit Requests"],
                  ["fees", "Deposit Fee Settings"],
                  ["subscriptions", "Subscriptions & Capital"],
                  ["history", "Processing History"],
                  ["device-activity", "Device Activity"],
                ].map(([section, label]) => (
                  <button
                    key={section}
                    type="button"
                    aria-current={
                      backendSection === section ? "page" : undefined
                    }
                    onClick={() => {
                      setBackendSection(section);
                      setBackendStatusFilter("all");
                      setBackendActionMessage("");
                      setBackendOffset(0);
                    }}
                    className={`rounded-lg px-3 py-2 text-xs font-medium transition ${
                      backendSection === section
                        ? "bg-blue-600 text-white"
                        : "text-zinc-400 hover:bg-zinc-800 hover:text-white"
                    }`}
                  >
                    {tx(label)}
                  </button>
                ))}
              </nav>

              {backendSection === "device-activity" && (
                <section className="space-y-4">
                  <div className="rounded-xl border border-zinc-800 bg-[#12141a] p-4">
                    <p className="text-xs text-zinc-400">
                      {tx("Visit records are kept for 12 months; device records are deleted after 24 months of inactivity.")}
                    </p>
                    <p className="mt-2 text-xs text-zinc-500">
                      {tx("Total devices")}: {deviceActivityTotal}
                    </p>
                  </div>
                  {deviceActivityError && (
                    <p
                      className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-xs text-rose-200"
                      role="alert"
                    >
                      {tx(deviceActivityError)}
                    </p>
                  )}
                  {deviceActivityLoading &&
                    deviceActivityDevices.length === 0 && (
                      <p className="text-sm text-zinc-400" role="status">
                        {tx("Loading…")}
                      </p>
                    )}
                  {!deviceActivityLoading &&
                    !deviceActivityError &&
                    deviceActivityDevices.length === 0 && (
                      <p className="text-sm text-zinc-400">
                        {tx("No device activity found.")}
                      </p>
                    )}
                  <div className="space-y-3">
                    {deviceActivityDevices.map((device) => {
                      const expanded =
                        expandedDeviceActivityId === device.device_uuid;
                      return (
                        <article
                          key={device.device_uuid}
                          className="rounded-2xl border border-zinc-800 bg-[#12141a] p-4 sm:p-5"
                        >
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                            <div className="min-w-0">
                              <h2 className="break-all font-semibold text-zinc-100">
                                {tx("Device ID")}: {device.display_id}
                              </h2>
                              <p className="mt-1 break-words text-sm text-zinc-300">
                                {tx("Device")}: {tx(device.device_label)}
                              </p>
                            </div>
                            <button
                              type="button"
                              aria-expanded={expanded}
                              onClick={() =>
                                void toggleDeviceVisitHistory(
                                  device.device_uuid,
                                )
                              }
                              className="shrink-0 rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800"
                            >
                              {tx(
                                expanded
                                  ? "Hide visit history"
                                  : "View visit history",
                              )}
                            </button>
                          </div>
                          <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-3">
                            <div>
                              <dt className="text-zinc-500">
                                {tx("First visit")}
                              </dt>
                              <dd className="mt-1 break-words text-zinc-200">
                                {formatDateTime(device.first_seen_at)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-zinc-500">
                                {tx("Last visit")}
                              </dt>
                              <dd className="mt-1 break-words text-zinc-200">
                                {formatDateTime(device.last_seen_at)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-zinc-500">
                                {tx("Total visits")}
                              </dt>
                              <dd className="mt-1 text-zinc-200">
                                {device.total_visits}
                              </dd>
                            </div>
                          </dl>
                          {expanded && (
                            <div className="mt-4 space-y-3 border-t border-zinc-800 pt-4">
                              <h3 className="text-sm font-medium text-zinc-200">
                                {tx("Visit history")} (
                                {deviceActivityVisitsTotal})
                              </h3>
                              {deviceActivityVisitsLoading &&
                                deviceActivityVisits.length === 0 && (
                                  <p
                                    className="text-xs text-zinc-400"
                                    role="status"
                                  >
                                    {tx("Loading…")}
                                  </p>
                                )}
                              {deviceActivityVisitsError && (
                                <p className="text-xs text-rose-300" role="alert">
                                  {tx(deviceActivityVisitsError)}
                                </p>
                              )}
                              {!deviceActivityVisitsLoading &&
                                !deviceActivityVisitsError &&
                                deviceActivityVisits.length === 0 && (
                                  <p className="text-xs text-zinc-400">
                                    {tx("No visits found.")}
                                  </p>
                                )}
                              <ul className="divide-y divide-zinc-800">
                                {deviceActivityVisits.map((visit) => (
                                  <li
                                    key={visit.visit_uuid}
                                    className="flex flex-col gap-2 py-3 text-xs sm:flex-row sm:items-start sm:justify-between"
                                  >
                                    <div className="space-y-1">
                                      <p className="text-zinc-200">
                                        {tx("First visit")}:{" "}
                                        {formatDateTime(visit.started_at)}
                                      </p>
                                      <p className="text-zinc-400">
                                        {tx("Last activity")}:{" "}
                                        {formatDateTime(
                                          visit.last_activity_at,
                                        )}
                                      </p>
                                      {visit.account_email && (
                                        <p className="break-all text-zinc-400">
                                          {tx("Account")}:{" "}
                                          {visit.account_email}
                                        </p>
                                      )}
                                    </div>
                                    <span className="shrink-0 rounded-full border border-zinc-700 px-2 py-1 text-[10px] text-zinc-300">
                                      {tx("Login status")}:{" "}
                                      {tx(
                                        visit.user_id
                                          ? "Logged in"
                                          : "Anonymous",
                                      )}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                              {deviceActivityVisitsHasMore && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void loadMoreDeviceVisitHistory()
                                  }
                                  disabled={deviceActivityVisitsLoadingMore}
                                  className="w-full rounded-lg border border-zinc-700 py-2 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                                >
                                  {deviceActivityVisitsLoadingMore
                                    ? tx("Loading…")
                                    : tx("Load more visits")}
                                </button>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                  {deviceActivityHasMore && (
                    <button
                      type="button"
                      onClick={() => void loadMoreDeviceActivity()}
                      disabled={deviceActivityLoadingMore}
                      className="w-full rounded-xl border border-zinc-700 py-3 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                    >
                      {deviceActivityLoadingMore
                        ? tx("Loading…")
                        : tx("Load more devices")}
                    </button>
                  )}
                </section>
              )}

              {backendSection === "subscriptions" && (
                <section className="space-y-5">
                  {adminSubscriptionError && (
                    <p
                      className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-xs text-rose-200"
                      role="alert"
                    >
                      {tx(adminSubscriptionError)}
                    </p>
                  )}
                  {adminSubscriptionMessage && (
                    <p
                      className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-3 text-xs text-blue-200"
                      role="status"
                    >
                      {tx(adminSubscriptionMessage)}
                    </p>
                  )}
                  <form
                    onSubmit={handleFundTradingReserve}
                    className="space-y-3 rounded-2xl border border-zinc-800 bg-[#12141a] p-5"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h2 className="font-semibold">
                        {tx("Trading capital reserve")}
                      </h2>
                      <p className="text-xs text-zinc-400">
                        {tx("Available")}:{" "}
                        {adminReserveBalance === null
                          ? tx("Loading…")
                          : formatCurrency(adminReserveBalance, "USD")}
                      </p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-[1fr_2fr_auto]">
                      <label className="space-y-1 text-xs text-zinc-400">
                        <span>{tx("Amount (USD)")}</span>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          required
                          value={adminReserveAmount}
                          onChange={(event) =>
                            setAdminReserveAmount(event.target.value)
                          }
                          className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                        />
                      </label>
                      <label className="space-y-1 text-xs text-zinc-400">
                        <span>{tx("Audit reason")}</span>
                        <input
                          type="text"
                          maxLength={500}
                          required
                          value={adminReserveReason}
                          onChange={(event) =>
                            setAdminReserveReason(event.target.value)
                          }
                          className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={
                          adminReserveSubmitting || adminSubscriptionLoading
                        }
                        className="self-end rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                      >
                        {adminReserveSubmitting
                          ? tx("Funding…")
                          : tx("Fund reserve")}
                      </button>
                    </div>
                    <p className="text-xs text-zinc-500">
                      {tx(
                        "This reserve funds only virtual trading capital. Every funding action is recorded in the audit ledger.",
                      )}
                    </p>
                  </form>

                  <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                    <div className="flex items-center justify-between gap-3">
                      <h2 className="font-semibold">
                        {tx("Pending subscription requests")}
                      </h2>
                      {adminSubscriptionLoading && (
                        <span className="text-xs text-zinc-400" role="status">
                          {tx("Loading…")}
                        </span>
                      )}
                    </div>
                    {adminSubscriptionRequests.length === 0 &&
                    !adminSubscriptionLoading ? (
                      <p className="mt-4 text-sm text-zinc-400">
                        {tx("No subscription requests are waiting for review.")}
                      </p>
                    ) : (
                      <ul className="mt-3 divide-y divide-zinc-800">
                        {adminSubscriptionRequests.map((request) => (
                          <li
                            key={request.request_id}
                            className="space-y-3 py-4"
                          >
                            <div className="flex flex-wrap justify-between gap-3 text-xs">
                              <div>
                                <p className="font-medium text-zinc-100">
                                  {request.email || request.user_id}
                                  {request.username
                                    ? ` · @${request.username}`
                                    : ""}
                                </p>
                                <p className="mt-1 text-zinc-400">
                                  {tx(request.request_kind)} ·{" "}
                                  {request.requested_plan}{" "}
                                  · {tx("Current plan")}:{" "}
                                  {request.current_plan}
                                </p>
                                {request.details?.payment_asset &&
                                request.details?.payment_network &&
                                request.details?.destination_address ? (
                                  <div className="mt-2 space-y-1 text-zinc-400">
                                    <p>
                                      {tx("Payment")}: {tx("Crypto transfer")}
                                    </p>
                                    <p>
                                      {tx("Asset & network")}:{" "}
                                      {request.details.payment_asset} ·{" "}
                                      {request.details.payment_network}
                                    </p>
                                    <div className="space-y-1">
                                      <p>{tx("Deposit address")}</p>
                                      <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
                                        <p className="break-all font-mono text-zinc-200">
                                          {request.details.destination_address}
                                        </p>
                                        <AddressCopyButton
                                          address={
                                            request.details.destination_address
                                          }
                                          translate={tx}
                                        />
                                      </div>
                                    </div>
                                  </div>
                                ) : (
                                  request.details?.payment_status && (
                                    <p className="mt-1 break-all text-zinc-400">
                                      {tx("Payment")}:{" "}
                                      {tx(request.details.payment_method)} ·{" "}
                                      {request.details.payment_name} ·{" "}
                                      {request.details.payment_reference}
                                    </p>
                                  )
                                )}
                              </div>
                              <time className="text-zinc-500">
                                {formatDateTime(request.requested_at)}
                              </time>
                            </div>
                            <label className="block space-y-1 text-xs text-zinc-400">
                              <span>{tx("Decision reason (required to reject)")}</span>
                              <input
                                type="text"
                                maxLength={1000}
                                value={adminSubscriptionReason}
                                onChange={(event) =>
                                  setAdminSubscriptionReason(event.target.value)
                                }
                                className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                              />
                            </label>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleAdminSubscriptionReview(
                                    request,
                                    "approve",
                                  )
                                }
                                disabled={
                                  Boolean(adminSubscriptionBusyId) ||
                                  adminSubscriptionLoading
                                }
                                className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
                              >
                                {adminSubscriptionBusyId === request.request_id
                                  ? tx("Processing…")
                                  : tx("Approve")}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleAdminSubscriptionReview(
                                    request,
                                    "reject",
                                  )
                                }
                                disabled={
                                  Boolean(adminSubscriptionBusyId) ||
                                  adminSubscriptionLoading ||
                                  !adminSubscriptionReason.trim()
                                }
                                className="rounded-lg border border-rose-500/40 px-3 py-2 text-xs font-medium text-rose-200 disabled:opacity-50"
                              >
                                {tx("Reject")}
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>
              )}

              {backendSection === "fees" && (
                <form
                  onSubmit={handleDepositFeeConfigSubmit}
                  className="space-y-4 rounded-2xl border border-zinc-800 bg-[#12141a] p-5"
                >
                  <div>
                    <h2 className="font-semibold">
                      {tx("Deposit Fee Settings")}
                    </h2>
                    <p className="mt-2 text-sm text-zinc-400">
                      {depositFeeLoading
                        ? tx("Loading…")
                        : depositFeePercent === null
                          ? tx("Deposit fee is not configured. New deposits are unavailable.")
                          : `${tx("Current deposit fee")}: ${formatNumber(depositFeePercent, appLocale, { maximumFractionDigits: 4 })}%`}
                    </p>
                    {depositFeeError && (
                      <p className="mt-2 text-sm text-rose-300" role="alert">
                        {tx(depositFeeError)}
                      </p>
                    )}
                  </div>
                  <label
                    htmlFor="admin-deposit-fee"
                    className="block text-sm font-medium"
                  >
                    {tx("Deposit fee percentage")}
                  </label>
                  <div className="flex flex-wrap gap-3">
                    <input
                      id="admin-deposit-fee"
                      type="number"
                      min="0"
                      max="99.9999"
                      step="0.0001"
                      value={adminDepositFeeDraft}
                      onChange={(event) =>
                        setAdminDepositFeeDraft(event.target.value)
                      }
                      disabled={depositFeeLoading || adminDepositFeeSaving}
                      className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                    />
                    <button
                      type="submit"
                      disabled={depositFeeLoading || adminDepositFeeSaving}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                    >
                      {adminDepositFeeSaving
                        ? tx("Saving…")
                        : tx("Save deposit fee")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveDepositFeeConfig(null)}
                      disabled={depositFeeLoading || adminDepositFeeSaving}
                      className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-200 disabled:opacity-50"
                    >
                      {tx("Clear and pause deposits")}
                    </button>
                  </div>
                  <p className="text-xs text-zinc-500">
                    {tx("Use a percentage from 0 to less than 100, with up to four decimal places.")}
                  </p>
                </form>
              )}

              {backendOverview && (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {[
                    [
                      "Pending withdrawals",
                      backendOverview.pending_withdrawals,
                    ],
                    ["Pending deposits", backendOverview.pending_deposits],
                    [
                      "Processing requests",
                      backendOverview.processing_requests,
                    ],
                    ["Recent decisions", backendOverview.recent_decisions],
                  ].map(([label, count]) => (
                    <div
                      key={label}
                      className="rounded-xl border border-zinc-800 bg-[#12141a] p-4"
                    >
                      <p className="text-xs text-zinc-400">{tx(label)}</p>
                      <p className="mt-2 text-2xl font-semibold text-zinc-100">
                        {Number(count) || 0}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {backendSection === "overview" && (
                <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-semibold">{tx("Recent requests")}</h2>
                    {backendLoading && (
                      <span className="text-xs text-zinc-400" role="status">
                        {tx("Loading…")}
                      </span>
                    )}
                  </div>
                  {backendRequests.length === 0 && !backendLoading ? (
                    <p className="mt-4 text-sm text-zinc-400">
                      {tx("No financial requests found.")}
                    </p>
                  ) : (
                    <ul className="mt-3 divide-y divide-zinc-800">
                      {backendRequests.map((request) => (
                        <li
                          key={`${request.request_kind}-${request.request_id}`}
                          className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                        >
                          <div>
                            <p className="font-medium text-zinc-100">
                              {tx(
                                request.request_kind === "withdrawal"
                                  ? "Withdrawal"
                                  : "Deposit",
                              )}{" "}
                              · {request.asset} ·{" "}
                              {formatFinancialAmount(request.amount)}
                            </p>
                            <p className="mt-1 text-zinc-500">
                              {request.user_name} ·{" "}
                              {formatDateTime(request.created_at)}
                            </p>
                          </div>
                          {renderTransactionStatusBadge(request.status, tx)}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setBackendSection("withdrawals")}
                      className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800"
                    >
                      {tx("Withdrawal Requests")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBackendSection("deposits")}
                      className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800"
                    >
                      {tx("Deposit Requests")}
                    </button>
                  </div>
                </div>
              )}

              {["withdrawals", "deposits"].includes(backendSection) && (
                <div className="space-y-4">
                  <div className="grid gap-3 rounded-2xl border border-zinc-800 bg-[#12141a] p-4 sm:grid-cols-[1fr_auto_auto]">
                    <label className="sr-only" htmlFor="backend-search">
                      {tx("Search requests")}
                    </label>
                    <input
                      id="backend-search"
                      type="search"
                      value={backendSearch}
                      onChange={(event) => {
                        setBackendSearch(event.target.value);
                        setBackendOffset(0);
                      }}
                      placeholder={tx(
                        "Search by user, account, asset, address, or reference",
                      )}
                      className="min-w-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
                    />
                    <label className="sr-only" htmlFor="backend-status">
                      {tx("Filter by status")}
                    </label>
                    <select
                      id="backend-status"
                      value={backendStatusFilter}
                      onChange={(event) => {
                        setBackendStatusFilter(event.target.value);
                        setBackendOffset(0);
                      }}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
                    >
                      {[
                        "all",
                        "pending",
                        "approved",
                        "declined",
                        "processing",
                        "completed",
                        "failed",
                        "verified",
                        "rejected",
                      ].map((status) => (
                        <option key={status} value={status}>
                          {tx(status === "all" ? "All statuses" : status)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setBackendRefreshKey((key) => key + 1)}
                      disabled={backendLoading}
                      className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                    >
                      {tx("Search")}
                    </button>
                  </div>

                  {backendLoading && backendRequests.length === 0 ? (
                    <p
                      className="rounded-xl border border-zinc-800 bg-[#12141a] p-5 text-sm text-zinc-400"
                      role="status"
                    >
                      {tx("Loading financial requests…")}
                    </p>
                  ) : backendRequests.length === 0 ? (
                    <p className="rounded-xl border border-zinc-800 bg-[#12141a] p-5 text-sm text-zinc-400">
                      {tx("No financial requests found.")}
                    </p>
                  ) : (
                    <ul className="space-y-3">
                      {backendRequests.map((request) => (
                        <li
                          key={`${request.request_kind}-${request.request_id}`}
                          className="rounded-2xl border border-zinc-800 bg-[#12141a] p-4 sm:p-5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="text-sm font-semibold text-zinc-100">
                                {request.user_name}{" "}
                                <span className="font-normal text-zinc-400">
                                  · {request.asset} ·{" "}
                                  {formatFinancialAmount(request.amount)}
                                </span>
                              </p>
                              <p className="mt-1 break-all font-mono text-[10px] text-zinc-500">
                                {request.user_id}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              {renderTransactionStatusBadge(request.status, tx)}
                              <span className="text-[10px] text-zinc-500">
                                {formatDateTime(request.created_at)}
                              </span>
                            </div>
                          </div>
                          <dl className="mt-4 grid gap-x-6 gap-y-3 text-xs sm:grid-cols-2 xl:grid-cols-3">
                            <div>
                              <dt className="text-zinc-500">
                                {tx("Account email")}
                              </dt>
                              <dd className="mt-1 break-all text-zinc-200">
                                {request.user_email}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-zinc-500">
                                {tx("Request ID")}
                              </dt>
                              <dd className="mt-1 break-all font-mono text-zinc-300">
                                {request.request_id}
                              </dd>
                            </div>
                            {request.request_kind === "withdrawal" && (
                              <>
                                <div>
                                  <dt className="text-zinc-500">
                                    {tx("Withdrawal amount")}
                                  </dt>
                                  <dd className="mt-1 text-zinc-200">
                                    {formatFinancialAmount(request.amount)}{" "}
                                    {request.asset}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-zinc-500">
                                    {tx("CoinMaster withdrawal fee (0%)")}
                                  </dt>
                                  <dd className="mt-1 text-zinc-200">
                                    {formatFinancialAmount(0)} {request.asset}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-zinc-500">
                                    {tx("Net withdrawal amount")}
                                  </dt>
                                  <dd className="mt-1 text-zinc-200">
                                    {formatFinancialAmount(request.amount)}{" "}
                                    {request.asset}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-zinc-500">
                                    {tx("Network")}
                                  </dt>
                                  <dd className="mt-1 text-zinc-200">
                                    {request.network}
                                  </dd>
                                </div>
                                <div className="sm:col-span-2 xl:col-span-3">
                                  <dt className="text-zinc-500">
                                    {tx("Destination address")}
                                  </dt>
                                  <dd className="mt-1 break-all font-mono text-zinc-200">
                                    {request.destination_address}
                                  </dd>
                                </div>
                              </>
                            )}
                            {request.request_kind === "deposit" && (
                              <>
                                <div>
                                  <dt className="text-zinc-500">
                                    {tx("Deposit amount")}
                                  </dt>
                                  <dd className="mt-1 text-zinc-200">
                                    {formatFinancialAmount(request.amount)}{" "}
                                    {request.asset}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-zinc-500">
                                    {tx("CoinMaster processing fee")}
                                    {request.fee_percent !== null &&
                                      request.fee_percent !== undefined &&
                                      Number.isFinite(
                                        Number(request.fee_percent),
                                      ) &&
                                      ` (${formatNumber(
                                        Number(request.fee_percent),
                                        appLocale,
                                        { maximumFractionDigits: 4 },
                                      )}%)`}
                                  </dt>
                                  <dd className="mt-1 text-zinc-200">
                                    {formatFinancialAmount(request.fee_amount)}{" "}
                                    {request.asset}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-zinc-500">
                                    {tx("Net deposit amount")}
                                  </dt>
                                  <dd className="mt-1 text-zinc-200">
                                    {formatFinancialAmount(request.net_amount)}{" "}
                                    {request.asset}
                                  </dd>
                                </div>
                              </>
                            )}
                            {request.admin_name && (
                              <div>
                                <dt className="text-zinc-500">
                                  {tx("Reviewed by")}
                                </dt>
                                <dd className="mt-1 text-zinc-200">
                                  {request.admin_name}{" "}
                                  {request.admin_email
                                    ? `(${request.admin_email})`
                                    : ""}
                                </dd>
                              </div>
                            )}
                            {request.decision_reason && (
                              <div className="sm:col-span-2 xl:col-span-3">
                                <dt className="text-zinc-500">
                                  {tx("Decision reason")}
                                </dt>
                                <dd className="mt-1 whitespace-pre-wrap text-zinc-200">
                                  {request.decision_reason}
                                </dd>
                              </div>
                            )}
                          </dl>

                          {request.request_kind === "deposit" &&
                            request.status === "pending" && (
                              <div className="mt-4 flex flex-wrap gap-2 border-t border-zinc-800 pt-4">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleBackendRequestAction(
                                      request,
                                      "approve",
                                    )
                                  }
                                  disabled={
                                    backendBusyRequestId === request.request_id
                                  }
                                  className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                                >
                                  {backendBusyRequestId === request.request_id
                                    ? tx("Processing…")
                                    : tx("Approve")}
                                </button>
                                {backendDeclineId === request.request_id ? (
                                  <form
                                    onSubmit={(event) => {
                                      event.preventDefault();
                                      handleBackendRequestAction(
                                        request,
                                        "decline",
                                      );
                                    }}
                                    className="flex min-w-full flex-col gap-2 sm:min-w-0 sm:flex-row"
                                  >
                                    <label
                                      className="sr-only"
                                      htmlFor={`deposit-decline-reason-${request.request_id}`}
                                    >
                                      {tx("Decline reason")}
                                    </label>
                                    <input
                                      id={`deposit-decline-reason-${request.request_id}`}
                                      required
                                      maxLength={1000}
                                      value={backendDeclineReason}
                                      onChange={(event) =>
                                        setBackendDeclineReason(
                                          event.target.value,
                                        )
                                      }
                                      placeholder={tx("Enter decline reason")}
                                      className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
                                    />
                                    <button
                                      type="submit"
                                      disabled={
                                        backendBusyRequestId ===
                                        request.request_id
                                      }
                                      className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                                    >
                                      {tx("Confirm decline")}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setBackendDeclineId(null);
                                        setBackendDeclineReason("");
                                      }}
                                      className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300"
                                    >
                                      {tx("Cancel")}
                                    </button>
                                  </form>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setBackendDeclineId(request.request_id);
                                      setBackendDeclineReason("");
                                    }}
                                    className="rounded-lg border border-rose-500/40 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/10"
                                  >
                                    {tx("Decline")}
                                  </button>
                                )}
                              </div>
                            )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {backendHasMore && (
                    <button
                      type="button"
                      onClick={loadMoreBackendRequests}
                      disabled={backendLoading}
                      className="w-full rounded-xl border border-zinc-700 py-3 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                    >
                      {backendLoading
                        ? tx("Loading…")
                        : tx("Load more requests")}
                    </button>
                  )}
                </div>
              )}

              {backendSection === "history" && (
                <div className="space-y-4">
                  <div className="grid gap-3 rounded-2xl border border-zinc-800 bg-[#12141a] p-4 sm:grid-cols-[1fr_auto_auto]">
                    <label className="sr-only" htmlFor="backend-history-search">
                      {tx("Search history")}
                    </label>
                    <input
                      id="backend-history-search"
                      type="search"
                      value={backendSearch}
                      onChange={(event) => setBackendSearch(event.target.value)}
                      placeholder={tx(
                        "Search users, admins, references, or reasons",
                      )}
                      className="min-w-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
                    />
                    <label className="sr-only" htmlFor="backend-history-kind">
                      {tx("Request type")}
                    </label>
                    <select
                      id="backend-history-kind"
                      value={backendRequestKind}
                      onChange={(event) =>
                        setBackendRequestKind(event.target.value)
                      }
                      className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
                    >
                      <option value="all">{tx("All types")}</option>
                      <option value="withdrawal">{tx("Withdrawal")}</option>
                      <option value="deposit">{tx("Deposit")}</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setBackendRefreshKey((key) => key + 1)}
                      disabled={backendLoading}
                      className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                    >
                      {tx("Search")}
                    </button>
                  </div>
                  {backendHistory.length === 0 && !backendLoading ? (
                    <p className="rounded-xl border border-zinc-800 bg-[#12141a] p-5 text-sm text-zinc-400">
                      {tx("No processing history found.")}
                    </p>
                  ) : (
                    <ul className="space-y-3">
                      {backendHistory.map((event) => (
                        <li
                          key={
                            event.action_id ||
                            `${event.request_id}-${event.action}-${event.created_at}`
                          }
                          className="rounded-xl border border-zinc-800 bg-[#12141a] p-4"
                        >
                          <div className="flex flex-wrap justify-between gap-2 text-xs">
                            <p className="font-semibold text-zinc-100">
                              {tx(
                                event.request_kind === "withdrawal"
                                  ? "Withdrawal"
                                  : "Deposit",
                              )}{" "}
                              ·{" "}
                              {tx(
                                event.action
                                  .replaceAll("_", " ")
                                  .replace(/^\w/, (letter) =>
                                    letter.toUpperCase(),
                                  ),
                              )}
                            </p>
                            <time
                              dateTime={event.created_at}
                              className="text-zinc-500"
                            >
                              {formatDateTime(event.created_at)}
                            </time>
                          </div>
                          <p className="mt-2 text-xs text-zinc-300">
                            {event.user_name} · {event.asset || "—"} ·{" "}
                            {event.amount === null
                              ? "—"
                              : `${formatAssetAmount(event.amount)} ${event.asset}`}
                          </p>
                          <p className="mt-1 break-all text-[10px] text-zinc-500">
                            {tx("Request ID")}: {event.request_id}
                          </p>
                          {event.actor_name && (
                            <p className="mt-2 text-xs text-zinc-400">
                              {tx("Admin")}: {event.actor_name}{" "}
                              {event.actor_email
                                ? `(${event.actor_email})`
                                : ""}
                            </p>
                          )}
                          {event.reason && (
                            <p className="mt-2 whitespace-pre-wrap text-xs text-amber-200">
                              {tx("Decision reason")}: {event.reason}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {backendLoading && (
                <p className="text-xs text-zinc-500" role="status">
                  {tx("Loading Backend data…")}
                </p>
              )}
            </section>
          )}
          {activeTab === "dashboard" && (
            <div className="space-y-6 max-w-7xl mx-auto">
              <section className="space-y-4 rounded-2xl border border-zinc-800/80 bg-[#12141a] p-5 shadow-xl">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-semibold text-base">
                      {tx("Subscription & Trading Capital")}
                    </h2>
                    <p className="mt-1 text-xs text-zinc-400">
                      {tx(
                        "Subscription changes take effect only after administrator approval. Expiry never removes allocated trading capital or history.",
                      )}
                    </p>
                  </div>
                  {subscriptionLoading && (
                    <span className="text-xs text-zinc-400" role="status">
                      {tx("Loading…")}
                    </span>
                  )}
                </div>
                {subscriptionError && (
                  <p
                    className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-200"
                    role="alert"
                  >
                    {tx(subscriptionError)}
                    <button
                      type="button"
                      onClick={() => {
                        setSubscriptionLoading(true);
                        setSubscriptionError("");
                        setSubscriptionRefreshKey((key) => key + 1);
                      }}
                      className="ml-2 underline"
                    >
                      {tx("Retry")}
                    </button>
                  </p>
                )}
                {subscriptionActionMessage &&
                  !subscriptionStatus?.pending_request && (
                  <p
                    className="rounded-lg border border-blue-500/20 bg-blue-500/5 p-3 text-xs text-blue-200"
                    role="status"
                  >
                    {tx(subscriptionActionMessage)}
                  </p>
                  )}
                {subscriptionStatus && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {[
                        [
                          "Effective plan",
                          subscriptionStatus.effective_plan,
                        ],
                        [
                          "Trading capital balance",
                          formatCurrency(
                            Number(subscriptionStatus.trading_balance),
                            "USD",
                          ),
                        ],
                        [
                          "Highest capital allocation",
                          formatCurrency(
                            Number(
                              subscriptionStatus.highest_capital_allocation,
                            ),
                            "USD",
                          ),
                        ],
                        [
                          "Subscription expires",
                          subscriptionStatus.expires_at
                            ? formatDateTime(subscriptionStatus.expires_at)
                            : tx("No expiry"),
                        ],
                      ].map(([label, value]) => (
                        <div
                          key={label}
                          className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3"
                        >
                          <p className="text-[10px] uppercase tracking-wide text-zinc-500">
                            {tx(label)}
                          </p>
                          <p className="mt-1 text-sm font-semibold text-zinc-100">
                            {label === "Effective plan"
                              ? tx(
                                  String(value).charAt(0).toUpperCase() +
                                    String(value).slice(1),
                                )
                              : value}
                          </p>
                        </div>
                      ))}
                    </div>
                    {subscriptionStatus.pending_request && (
                      <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200">
                        {tx(
                          "Plan change pending review. Your plan will activate once approved.",
                        )}
                      </p>
                    )}
                    <div>
                      <p className="mb-2 text-xs font-medium text-zinc-300">
                        {tx("Request a plan change")}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {["free", "starter", "pro", "advanced"]
                          .filter(
                            (planKey) =>
                              planKey !== "free" ||
                              subscriptionStatus.effective_plan !== "free",
                          )
                          .map((planKey) => {
                            const isCurrent =
                              planKey === subscriptionStatus.effective_plan &&
                              planKey !== "free";
                            const planLabel =
                              planKey.charAt(0).toUpperCase() +
                              planKey.slice(1);
                            return (
                              <button
                                key={planKey}
                                type="button"
                                onClick={() =>
                                  void handleSubscriptionRequest(planKey)
                                }
                                disabled={
                                  subscriptionBusy ||
                                  subscriptionLoading ||
                                  Boolean(
                                    subscriptionStatus.pending_request,
                                  )
                                }
                                className="rounded-lg border border-zinc-700 px-3 py-2 text-left text-xs text-zinc-200 transition hover:border-blue-500/50 hover:bg-blue-500/5 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <span className="block font-semibold">
                                  {tx(isCurrent ? "Renew" : "Request")}{" "}
                                  {tx(planLabel)}
                                </span>
                                <span className="mt-1 block text-[10px] text-zinc-400">
                                  {formatCurrency(PLAN_PRICES[planKey], "USD")}{" "}
                                  / {tx("Monthly")} ·{" "}
                                  {formatCurrency(
                                    PLAN_TRADING_CAPITAL[planKey],
                                    "USD",
                                  )}{" "}
                                  {tx("capital allocation")}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                      {subscriptionCheckoutPlan && (
                        <form
                          onSubmit={handleSubscriptionCheckoutSubmit}
                          className="mt-3 grid gap-3 rounded-xl border border-blue-500/20 bg-blue-500/5 p-4 sm:grid-cols-2"
                        >
                          <div className="sm:col-span-2">
                            <p className="text-xs font-semibold text-blue-200">
                              {tx("Checkout")} · {tx(subscriptionCheckoutPlan[0].toUpperCase() + subscriptionCheckoutPlan.slice(1))}
                            </p>
                            <p className="mt-1 text-[11px] text-zinc-400">
                              {formatCurrency(
                                PLAN_PRICES[subscriptionCheckoutPlan],
                                "USD",
                              )}{" "}
                              {tx("for one month")}. {tx(
                                "No plan benefit or trading capital becomes active until an administrator approves the payment.",
                              )}
                            </p>
                          </div>
                          {subscriptionPaymentOptionsLoading ? (
                            <p
                              className="text-xs text-zinc-400 sm:col-span-2"
                              role="status"
                            >
                              {tx("Loading…")}
                            </p>
                          ) : subscriptionPaymentOptionsError ? (
                            <p
                              className="text-xs text-rose-300 sm:col-span-2"
                              role="alert"
                            >
                              {tx(subscriptionPaymentOptionsError)}
                            </p>
                          ) : (
                            <>
                              <label className="space-y-1 text-xs text-zinc-400">
                                <span>{tx("Cryptocurrency")}</span>
                                <select
                                  value={subscriptionPaymentAsset}
                                  onChange={(event) => {
                                    const nextAsset = event.target.value;
                                    setSubscriptionPaymentAsset(nextAsset);
                                    setSubscriptionPaymentNetwork(
                                      subscriptionPaymentOptions.find(
                                        (wallet) =>
                                          wallet.asset === nextAsset,
                                      )?.network || "",
                                    );
                                  }}
                                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                                >
                                  {subscriptionPaymentAssets.map((asset) => (
                                    <option key={asset} value={asset}>
                                      {asset}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="space-y-1 text-xs text-zinc-400">
                                <span>{tx("Network")}</span>
                                <select
                                  value={subscriptionPaymentNetwork}
                                  onChange={(event) =>
                                    setSubscriptionPaymentNetwork(
                                      event.target.value,
                                    )
                                  }
                                  className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white"
                                >
                                  {subscriptionPaymentNetworks.map(
                                    (network) => (
                                      <option key={network} value={network}>
                                        {network}
                                      </option>
                                    ),
                                  )}
                                </select>
                              </label>
                              {selectedSubscriptionWallet && (
                                <div className="space-y-2 sm:col-span-2">
                                  <p className="text-xs text-zinc-400">
                                    {tx("Deposit address")}
                                  </p>
                                  <div className="flex flex-col items-start gap-3 rounded-lg border border-zinc-800 bg-[#161821] p-3 sm:flex-row sm:items-center sm:justify-between">
                                    <p className="min-w-0 break-all font-mono text-sm text-zinc-200">
                                      {selectedSubscriptionWallet.address}
                                    </p>
                                    <AddressCopyButton
                                      address={
                                        selectedSubscriptionWallet.address
                                      }
                                      translate={tx}
                                    />
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                          <div className="flex flex-wrap gap-2 sm:col-span-2">
                            <button
                              type="submit"
                              disabled={
                                subscriptionBusy ||
                                subscriptionPaymentOptionsLoading ||
                                Boolean(subscriptionPaymentOptionsError) ||
                                !selectedSubscriptionWallet?.address
                              }
                              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white disabled:opacity-50"
                            >
                              {subscriptionBusy
                                ? tx("Submitting…")
                                : tx("Done")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSubscriptionCheckoutPlan(null)}
                              className="rounded-lg border border-zinc-700 px-4 py-2 text-xs text-zinc-300"
                            >
                              {tx("Cancel")}
                            </button>
                          </div>
                        </form>
                      )}
                      {subscriptionStatus.pending_request && (
                        <p className="mt-2 text-xs text-zinc-500">
                          {tx(
                            "A request is already awaiting review. Another change can be requested after it is decided.",
                          )}
                        </p>
                      )}
                    </div>
                    <p className="text-[10px] leading-5 text-zinc-500">
                      {tx(
                        "Trading is currently a preview and does not execute orders or manage positions. Plan restrictions will apply to new orders when server-side trading is available; existing balances and history are preserved.",
                      )}
                    </p>
                  </>
                )}
              </section>

              {/* TOP MARKETS */}
              <div className="bg-[#12141a] border border-zinc-800/80 rounded-2xl p-5 shadow-xl">
                <div className="flex justify-between items-center mb-4">
                  <div>
                    <h2 className="font-semibold text-base">
                      {tx("Crypto prices")}
                    </h2>
                    <p className="text-[10px] text-zinc-500 mt-1">
                      {tx("Public prices via CoinGecko")}
                      {pricesUpdatedAt
                        ? ` · Updated ${pricesUpdatedAt.toLocaleTimeString()}`
                        : ""}
                    </p>
                  </div>
                  <button
                    onClick={() => navigateToTab("markets")}
                    className="text-xs text-blue-400 hover:underline font-medium"
                  >
                    {tx("More markets →")}
                  </button>
                </div>
                {priceError && (
                  <p className="mb-3 text-xs text-amber-300" role="status">
                    {pricesUpdatedAt
                      ? tx(
                          `Price refresh failed; showing the last successful prices. ${priceError}`,
                        )
                      : tx(`Prices are unavailable. ${priceError}`)}
                    <button
                      type="button"
                      onClick={() => setPriceRefreshKey((key) => key + 1)}
                      className="ml-2 underline"
                    >
                      {tx("Retry")}
                    </button>
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {marketTickers.map((m) => (
                    <div
                      key={m.id}
                      className="bg-[#161821] border border-zinc-800/60 rounded-xl p-3.5 flex justify-between items-center"
                    >
                      <div>
                        <div className="font-semibold text-sm">{m.name}</div>
                        <div className="text-xs text-zinc-500 mt-0.5">
                          {m.symbol}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono text-sm font-semibold">
                          {Number.isFinite(m.price)
                            ? formatCurrency(m.price, displayCurrency)
                            : priceLoading
                              ? tx("Loading…")
                              : tx("Unavailable")}
                        </div>
                        {Number.isFinite(m.price) && (
                          <div
                            className={`text-xs font-mono mt-0.5 ${m.positive ? "text-emerald-400" : "text-rose-400"}`}
                          >
                            {m.change}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* RECENT TRANSACTIONS SNAPSHOT (Separate from Wallet Section Ledger) */}
              <div className="bg-[#12141a] border border-zinc-800/80 rounded-2xl p-5 shadow-xl">
                <div className="flex justify-between items-center mb-4">
                  <h2 className="font-semibold text-base">
                    {tx("Recent Transactions (Quick View)")}
                  </h2>
                  <button
                    onClick={() => navigateToTab("transactions")}
                    className="text-xs text-blue-400 hover:underline font-medium"
                  >
                    {tx("View Transaction History →")}
                  </button>
                </div>
                {transactionsLoading ? (
                  <div className="py-8 text-center text-xs text-zinc-500">
                    {tx("Loading Supabase records...")}
                  </div>
                ) : transactionsError ? (
                  <div
                    className="py-8 text-center text-xs text-rose-300"
                    role="alert"
                  >
                    <p>{tx(transactionsError)}</p>
                    <button
                      type="button"
                      onClick={refreshAccountActivity}
                      className="mt-2 text-blue-400 hover:text-blue-300 underline"
                    >
                      {tx("Try again")}
                    </button>
                  </div>
                ) : transactions.length === 0 ? (
                  <div className="py-8 text-center text-xs text-zinc-500">
                    {tx("No transaction records in database")}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-zinc-800 text-zinc-500">
                          <th className="pb-3 font-medium">{tx("Type")}</th>
                          <th className="pb-3 font-medium">{tx("Amount")}</th>
                          <th className="pb-3 font-medium">{tx("Status")}</th>
                          <th className="pb-3 font-medium">{tx("Date")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60">
                        {transactions.slice(0, 4).map((transaction) => (
                          <tr key={transaction.id}>
                            <td className="py-3 font-medium text-zinc-200 capitalize">
                              {tx(transaction.type.replaceAll("_", " "))}
                            </td>
                            <td className="py-3 font-mono">
                              {formatAssetAmount(transaction.amount)}
                            </td>
                            <td className="py-3">
                              {renderTransactionStatusBadge(
                                transaction.status,
                                tx,
                                transaction.type === "deposit" &&
                                  transaction.status === "pending",
                              )}
                            </td>
                            <td className="py-3 text-zinc-500">
                              {formatDate(transaction.created_at)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* PRICE REFERENCE AND TRADE PREVIEW ENTRY */}
              <div className="bg-[#12141a] border border-zinc-800/80 rounded-2xl p-5 shadow-xl space-y-4">
                <div className="flex justify-between items-center">
                  <div className="flex items-center space-x-3">
                    <span className="font-bold text-base">
                      {selectedAsset.symbol} / {displayCurrency}
                    </span>
                    <span className="text-emerald-400 font-mono text-sm">
                      {formatCurrency(usableSelectedAssetPrice, displayCurrency)}
                    </span>
                  </div>
                  <button
                    onClick={() => setHideChart(!hideChart)}
                    className="text-xs bg-zinc-900 border border-zinc-800 px-3 py-1.5 rounded-lg text-zinc-400 hover:text-white"
                  >
                    {hideChart ? tx("Show chart") : tx("Hide chart")}
                  </button>
                </div>

                {!hideChart && (
                  <div className="h-48 bg-zinc-950 border border-zinc-800/80 rounded-xl flex items-center justify-center text-xs text-zinc-600 font-mono">
                    {tx(
                      "Public price reference only. Price history chart unavailable.",
                    )}
                  </div>
                )}

                <div className="bg-[#161821] border border-zinc-800/80 rounded-xl p-4 space-y-4">
                  <div className="grid grid-cols-2 gap-2 p-1 bg-zinc-900 rounded-lg">
                    {["buy", "sell"].map((act) => (
                      <button
                        key={act}
                        onClick={() => setTradeAction(act)}
                        className={`py-2 rounded-md font-semibold text-xs capitalize transition ${
                          tradeAction === act
                            ? "bg-emerald-500 text-zinc-950 shadow"
                            : "text-zinc-400 hover:text-white"
                        }`}
                      >
                        {act}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <AssetAmountEntry
                      id="trade-quick-quantity"
                      label={
                        tradeAction === "convert"
                          ? "From asset"
                          : "Asset quantity"
                      }
                      asset={selectedAsset.symbol}
                      displayCurrency={displayCurrency}
                      assetPrice={usableSelectedAssetPrice}
                      amount={tradeAmount}
                      onAmountChange={setTradeAmount}
                      translate={tx}
                      className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-mono text-white focus:border-blue-500 focus:outline-none"
                    />
                    <div>
                      <p className="text-[10px] text-zinc-400 font-medium uppercase">
                        {tx(
                          tradeAction === "convert"
                            ? "Estimated receive"
                            : "Estimated value",
                        )}
                        {tradeAction !== "convert" && ` · ${displayCurrency}`}
                      </p>
                      <p
                        aria-live="polite"
                        aria-atomic="true"
                        className="mt-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-white"
                      >
                        {tradeAction === "convert"
                          ? conversionEstimate === null
                            ? Number.isFinite(parsedTradeAmount) &&
                              parsedTradeAmount > 0
                              ? tx("Price unavailable")
                              : tx("Enter a valid amount")
                            : `${formatAssetAmount(conversionEstimate)} ${selectedDestinationAsset.symbol}`
                          : tradeEstimate === null
                            ? tx("Enter a quantity to estimate")
                            : formatCurrency(tradeEstimate, displayCurrency)}
                      </p>
                    </div>
                  </div>
                  {tradeAction === "convert" && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="trade-quick-destination"
                          className="text-[10px] text-zinc-400 font-medium uppercase"
                        >
                          {tx("To asset")}
                        </label>
                        <select
                          id="trade-quick-destination"
                          value={selectedDestinationAsset.symbol}
                          onChange={(event) => {
                            const asset = PRICED_CRYPTO_ASSETS.find(
                              (candidate) =>
                                candidate.symbol === event.target.value,
                            );
                            if (asset) {
                              setSelectedDestinationAsset({
                                symbol: asset.symbol,
                                name: asset.name,
                              });
                            }
                          }}
                          className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white"
                        >
                          {PRICED_CRYPTO_ASSETS.map((asset) => (
                            <option
                              key={asset.id}
                              value={asset.symbol}
                              disabled={asset.symbol === selectedAsset.symbol}
                            >
                              {asset.name} ({asset.symbol})
                            </option>
                          ))}
                        </select>
                      </div>
                      <p className="self-end text-[10px] text-zinc-500">
                        {tx("Reference price")} · {selectedAsset.symbol}:{" "}
                        {formatCurrency(
                          usableSelectedAssetPrice,
                          displayCurrency,
                        )}
                        {" · "}
                        {selectedDestinationAsset.symbol}:{" "}
                        {formatCurrency(
                          usableDestinationAssetPrice,
                          displayCurrency,
                        )}
                      </p>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={openTradePreview}
                    className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-xl transition text-xs"
                  >
                    {tx("View estimate")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === "markets" && (
            <section className="mx-auto max-w-7xl space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="text-xl font-bold">{tx("Crypto Market Overview")}</h1>
                  <p className="mt-1 text-xs text-zinc-400">
                    {tx("Live cryptocurrency market data from CoinGecko")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMarketRefreshKey((key) => key + 1)}
                  disabled={marketLoading}
                  className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 disabled:opacity-50"
                >
                  {marketLoading ? tx("Refreshing…") : tx("Refresh")}
                </button>
              </div>
              {marketError && (
                <div
                  className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs text-amber-200"
                  role="status"
                >
                  <p>{tx(marketError)}</p>
                  <button
                    type="button"
                    onClick={() => setMarketRefreshKey((key) => key + 1)}
                    className="mt-2 underline"
                  >
                    {tx("Retry")}
                  </button>
                </div>
              )}
              {pryPublicError && (
                <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200" role="status">
                  {tx(pryPublicError)}
                </p>
              )}
              {marketUpdatedAt && (
                <p className="text-[10px] text-zinc-500" role="status">
                  {tx("Market data last updated")} {formatDateTime(marketUpdatedAt)}.
                  {marketStale
                    ? ` ${tx("This data may be outdated; refresh before relying on it.")}`
                    : ""}
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  [
                    "Market capitalisation",
                    marketGlobal?.total_market_cap?.[displayCurrency.toLowerCase()],
                    "currency",
                  ],
                  [
                    "24h volume",
                    marketGlobal?.total_volume?.[displayCurrency.toLowerCase()],
                    "currency",
                  ],
                  [
                    "BTC dominance",
                    marketGlobal?.market_cap_percentage?.btc,
                    "percent",
                  ],
                  [
                    "Active cryptocurrencies",
                    marketGlobal?.active_cryptocurrencies,
                    "number",
                  ],
                ].map(([label, value, format]) => (
                  <div key={label} className="rounded-xl border border-zinc-800 bg-[#12141a] p-4">
                    <p className="text-[10px] uppercase tracking-wide text-zinc-500">{tx(label)}</p>
                    <p className="mt-2 text-lg font-semibold text-zinc-100">
                      {value == null
                        ? marketLoading
                          ? tx("Loading…")
                          : tx("Unavailable")
                        : format === "currency"
                          ? formatCurrency(Number(value), displayCurrency)
                          : format === "percent"
                            ? `${formatNumber(Number(value), appLocale, { maximumFractionDigits: 2 })}%`
                            : formatNumber(Number(value), appLocale, { maximumFractionDigits: 0 })}
                    </p>
                  </div>
                ))}
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                {[
                  ["Top gainers", marketCoins.filter((coin) => Number(coin.price_change_percentage_24h) > 0).sort((a, b) => b.price_change_percentage_24h - a.price_change_percentage_24h).slice(0, 5), "text-emerald-400"],
                  ["Top losers", marketCoins.filter((coin) => Number(coin.price_change_percentage_24h) < 0).sort((a, b) => a.price_change_percentage_24h - b.price_change_percentage_24h).slice(0, 5), "text-rose-400"],
                ].map(([label, coins, changeClass]) => (
                  <div key={label} className="rounded-2xl border border-zinc-800 bg-[#12141a] p-4">
                    <h2 className="text-sm font-semibold">{tx(label)}</h2>
                    <div className="mt-3 space-y-2">
                      {coins.length === 0 ? (
                        <p className="text-xs text-zinc-500">{tx("No market data")}</p>
                      ) : coins.map((coin) => (
                        <button
                          key={coin.id}
                          type="button"
                          onClick={() => handleMarketCoinSelect(coin)}
                          className="flex w-full items-center justify-between rounded-lg px-2 py-2 text-xs hover:bg-zinc-800/60"
                        >
                          <span className="text-zinc-200">{coin.name} <span className="text-zinc-500">{coin.symbol?.toUpperCase()}</span></span>
                          <span className={`font-mono ${changeClass}`}>
                            {coin.price_change_percentage_24h >= 0 ? "+" : ""}
                            {formatNumber(Number(coin.price_change_percentage_24h), appLocale, { maximumFractionDigits: 2 })}%
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <section className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="font-semibold">{tx("Crypto news")}</h2>
                      <p className="mt-1 text-[10px] text-zinc-500">
                        {tx("Headlines from CryptoSlate and CoinDesk")}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setMarketNewsRefreshKey((key) => key + 1)
                      }
                      disabled={marketNewsLoading}
                      className="rounded-lg border border-zinc-700 px-3 py-2 text-[10px] text-zinc-300 disabled:opacity-50"
                    >
                      {marketNewsLoading ? tx("Refreshing…") : tx("Refresh")}
                    </button>
                  </div>
                  {marketNewsUpdatedAt && (
                    <p className="mt-2 text-[10px] text-zinc-500" role="status">
                      {tx("Feed checked")} {formatDateTime(marketNewsUpdatedAt)}
                      {marketNewsStale
                        ? ` · ${tx("Some data may be outdated.")}`
                        : ""}
                    </p>
                  )}
                  {marketNewsError && (
                    <p className="mt-3 text-xs text-amber-300" role="status">
                      {tx(marketNewsError)}
                    </p>
                  )}
                  {marketNews.length ? (
                    <ul className="mt-3 divide-y divide-zinc-800">
                      {marketNews.slice(0, 7).map((item) => (
                        <li key={item.url} className="py-3">
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-medium text-zinc-200 hover:text-blue-300"
                          >
                            {item.title}
                          </a>
                          {item.summary && (
                            <p className="mt-1 text-[10px] leading-5 text-zinc-400">
                              {item.summary}
                            </p>
                          )}
                          <p className="mt-1 text-[10px] text-zinc-600">
                            {item.source} · {formatDateTime(item.publishedAt)}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-4 text-xs text-zinc-500" role="status">
                      {marketNewsLoading
                        ? tx("Loading news…")
                        : tx("No headlines are currently available.")}
                    </p>
                  )}
                </section>
                <section className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                  <h2 className="font-semibold">{tx("Notable market events")}</h2>
                  <p className="mt-1 text-[10px] text-zinc-500">
                    {tx(
                      "Detected from live 24-hour market moves; this is not an official event calendar.",
                    )}
                  </p>
                  {marketEventItems.length ? (
                    <ul className="mt-3 divide-y divide-zinc-800">
                      {marketEventItems.slice(0, 8).map((event) => (
                        <li
                          key={event.id}
                          className="flex items-start justify-between gap-3 py-3"
                        >
                          <div>
                            <p className="text-xs text-zinc-200">{event.title}</p>
                            <p className="mt-1 text-[10px] text-zinc-600">
                              {event.updatedAt
                                ? formatDateTime(event.updatedAt)
                                : tx("Awaiting market update")}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 text-xs font-mono ${
                              event.change >= 0
                                ? "text-emerald-400"
                                : "text-rose-400"
                            }`}
                          >
                            {event.change >= 0 ? "+" : ""}
                            {formatNumber(event.change, appLocale, {
                              maximumFractionDigits: 2,
                            })}
                            %
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-4 text-xs text-zinc-500">
                      {tx("No notable 24-hour moves are detected.")}
                    </p>
                  )}
                </section>
              </div>
              <div className="grid gap-3 md:grid-cols-[minmax(220px,1fr)_180px_220px]">
                <label className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="search"
                    value={marketSearch}
                    onChange={(event) => setMarketSearch(event.target.value)}
                    placeholder={tx("Search coins")}
                    className="w-full rounded-xl border border-zinc-800 bg-[#12141a] py-2.5 pl-9 pr-3 text-xs text-white"
                  />
                </label>
                <select
                  value={marketFilter}
                  onChange={(event) => setMarketFilter(event.target.value)}
                  className="rounded-xl border border-zinc-800 bg-[#12141a] px-3 py-2.5 text-xs text-white"
                >
                  <option value="all">{tx("All coins")}</option>
                  <option value="gainers">{tx("24h gainers")}</option>
                  <option value="losers">{tx("24h losers")}</option>
                  <option value="top10">{tx("Top 10 by market cap")}</option>
                </select>
                <select
                  value={marketSort}
                  onChange={(event) => setMarketSort(event.target.value)}
                  className="rounded-xl border border-zinc-800 bg-[#12141a] px-3 py-2.5 text-xs text-white"
                >
                  <option value="market_cap_desc">{tx("Market cap: high to low")}</option>
                  <option value="market_cap_asc">{tx("Market cap: low to high")}</option>
                  <option value="price_desc">{tx("Price: high to low")}</option>
                  <option value="price_asc">{tx("Price: low to high")}</option>
                  <option value="change_desc">{tx("24h change: high to low")}</option>
                  <option value="change_asc">{tx("24h change: low to high")}</option>
                </select>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-[#12141a]">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead className="text-zinc-500">
                    <tr className="border-b border-zinc-800">
                      <th className="px-4 py-3 font-medium">{tx("Asset")}</th>
                      <th className="px-4 py-3 text-right font-medium">
                        {tx("Price")}
                      </th>
                      <th className="px-4 py-3 text-right font-medium">
                        {tx("24h change")}
                      </th>
                      <th className="px-4 py-3 text-right font-medium">{tx("Market cap")}</th>
                      <th className="px-4 py-3 text-right font-medium">{tx("24h volume")}</th>
                      <th className="px-4 py-3 text-right font-medium">
                        {tx("Action")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {marketCoinsWithPry
                      .filter((coin) => {
                        const query = marketSearch.trim().toLowerCase();
                        if (query && !`${coin.name} ${coin.symbol}`.toLowerCase().includes(query)) return false;
                        if (marketFilter === "gainers") return coin.price_change_percentage_24h > 0;
                        if (marketFilter === "losers") return coin.price_change_percentage_24h < 0;
                        if (marketFilter === "top10") return coin.id !== "pry" && coin.market_cap_rank <= 10;
                        return true;
                      })
                      .sort((a, b) => {
                        if (marketSort === "market_cap_asc") return a.market_cap - b.market_cap;
                        if (marketSort === "price_desc") return b.current_price - a.current_price;
                        if (marketSort === "price_asc") return a.current_price - b.current_price;
                        if (marketSort === "change_desc") return b.price_change_percentage_24h - a.price_change_percentage_24h;
                        if (marketSort === "change_asc") return a.price_change_percentage_24h - b.price_change_percentage_24h;
                        return b.market_cap - a.market_cap;
                      })
                      .map((coin) => (
                        <tr key={coin.id}>
                          <td className="px-4 py-4">
                            <button type="button" onClick={() => handleMarketCoinSelect(coin)} className="text-left">
                              <p className="font-semibold text-zinc-100">{coin.name}</p>
                              <p className="mt-1 text-zinc-500">
                                {coin.symbol?.toUpperCase()}
                                {coin.market_cap_rank ? ` · #${coin.market_cap_rank}` : ` · ${tx("Internal asset")}`}
                              </p>
                            </button>
                          </td>
                          <td className="px-4 py-4 text-right font-mono text-zinc-200">
                            {formatCurrency(
                              Number(coin.current_price),
                              coin.id === "pry" ? "USD" : displayCurrency,
                            )}
                          </td>
                          <td
                            className={`px-4 py-4 text-right font-mono ${
                              coin.price_change_percentage_24h == null
                                ? "text-zinc-500"
                                : coin.price_change_percentage_24h >= 0
                                  ? "text-emerald-400"
                                  : "text-rose-400"
                            }`}
                          >
                            {coin.price_change_percentage_24h == null
                              ? tx("Unavailable")
                              : `${coin.price_change_percentage_24h >= 0 ? "+" : ""}${formatNumber(Number(coin.price_change_percentage_24h), appLocale, { maximumFractionDigits: 2 })}%`}
                          </td>
                          <td className="px-4 py-4 text-right font-mono text-zinc-300">
                            {coin.market_cap != null &&
                            Number.isFinite(Number(coin.market_cap))
                              ? formatCurrency(Number(coin.market_cap), displayCurrency)
                              : tx("Not applicable")}
                          </td>
                          <td className="px-4 py-4 text-right font-mono text-zinc-300">
                            {coin.total_volume != null &&
                            Number.isFinite(Number(coin.total_volume))
                              ? formatCurrency(Number(coin.total_volume), displayCurrency)
                              : tx("Not applicable")}
                          </td>
                          <td className="px-4 py-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleMarketCoinSelect(coin)}
                              className="rounded-lg border border-blue-500/30 px-3 py-2 text-blue-300 hover:bg-blue-500/10"
                            >
                              {tx("Details")}
                            </button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
              {selectedMarketCoin && (
                <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div>
                        <h2 className="font-semibold">{selectedMarketCoin.name}</h2>
                        <p className="text-xs text-zinc-500">
                          {selectedMarketCoin.symbol?.toUpperCase()}
                          {selectedMarketCoin.market_cap_rank
                            ? ` · #${selectedMarketCoin.market_cap_rank}`
                            : ` · ${tx("Internal asset")}`}
                        </p>
                      </div>
                    </div>
                    <a
                      href={`/markets/${encodeURIComponent(selectedMarketCoin.id)}`}
                      className="rounded-lg border border-blue-500/30 px-3 py-2 text-xs text-blue-300 hover:bg-blue-500/10"
                    >
                      {tx("Open detail page")}
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setMarketChart([]);
                        setMarketChartError("");
                        setMarketChartUpdatedAt(null);
                        setMarketChartStale(false);
                        setSelectedMarketCoin(null);
                      }}
                      className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300"
                    >
                      {tx("Close")}
                    </button>
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {(selectedMarketCoin.id === "pry"
                      ? [
                          ["Price", formatCurrency(Number(selectedMarketCoin.current_price), "USD")],
                          ["Price mode", pryPublicConfig?.price_mode || "Unavailable"],
                          ["Price limits", `${formatCurrency(Number(pryPublicConfig?.lower_limit), "USD")} – ${formatCurrency(Number(pryPublicConfig?.upper_limit), "USD")}`],
                          ["Movement", pryPublicConfig?.paused ? "Paused" : "Enabled"],
                        ]
                      : [
                          ["Price", formatCurrency(Number(selectedMarketCoin.current_price), displayCurrency)],
                          ["24h change", selectedMarketCoin.price_change_percentage_24h == null ? tx("Unavailable") : `${selectedMarketCoin.price_change_percentage_24h >= 0 ? "+" : ""}${formatNumber(Number(selectedMarketCoin.price_change_percentage_24h), appLocale, { maximumFractionDigits: 2 })}%`],
                          ["Market cap", formatCurrency(Number(selectedMarketCoin.market_cap), displayCurrency)],
                          ["24h volume", formatCurrency(Number(selectedMarketCoin.total_volume), displayCurrency)],
                        ]
                    ).map(([label, value]) => (
                      <div key={label} className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-3">
                        <p className="text-[10px] uppercase text-zinc-500">{tx(label)}</p>
                        <p className="mt-1 text-sm font-semibold text-zinc-100">{tx(value)}</p>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2" aria-label={tx("Chart timeframe")}>
                    {MARKET_CHART_TIMEFRAMES.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        aria-pressed={marketChartTimeframe === item.value}
                        onClick={() => {
                          setMarketChartTimeframe(item.value);
                          setMarketChartLoading(true);
                          setMarketChartError("");
                        }}
                        className={`rounded-lg px-3 py-2 text-xs ${
                          marketChartTimeframe === item.value
                            ? "bg-blue-500/20 text-blue-200"
                            : "border border-zinc-800 text-zinc-400 hover:text-white"
                        }`}
                      >
                        {item.value}
                      </button>
                    ))}
                  </div>
                  <div className="mt-4 h-64 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
                    {marketChartLoading ? (
                      <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                        {tx(`Loading ${marketChartTimeframe} chart…`)}
                      </div>
                    ) : marketChartError ? (
                      <div className="flex h-full items-center justify-center text-xs text-amber-300">{tx(marketChartError)}</div>
                    ) : visibleMarketChart.length > 1 ? (
                      <svg
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        className="h-full w-full"
                        role="img"
                        aria-label={tx(`${selectedMarketCoin.name} ${marketChartTimeframe} price chart`)}
                      >
                        <polyline
                          fill="none"
                          stroke="#3b82f6"
                          strokeWidth="1.2"
                          vectorEffect="non-scaling-stroke"
                          points={marketChartPricePath}
                        />
                        <polyline
                          fill="none"
                          stroke="#22d3ee"
                          strokeWidth="1"
                          vectorEffect="non-scaling-stroke"
                          points={marketChartSma20Path}
                        />
                        <polyline
                          fill="none"
                          stroke="#f59e0b"
                          strokeWidth="1"
                          vectorEffect="non-scaling-stroke"
                          points={marketChartSma50Path}
                        />
                      </svg>
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-zinc-500">{tx("Chart unavailable")}</div>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-zinc-400">
                    <span className="text-blue-300">{tx("Price")}</span>
                    <span className="text-cyan-300">{tx("SMA 20")}</span>
                    <span className="text-amber-300">{tx("SMA 50")}</span>
                    <span>
                      {tx("RSI 14")}:{" "}
                      {Number.isFinite(marketChartRsi)
                        ? formatNumber(marketChartRsi, appLocale, {
                            maximumFractionDigits: 1,
                          })
                        : tx("Unavailable")}
                    </span>
                  </div>
                  {marketChartUpdatedAt && (
                    <p className="mt-2 text-[10px] text-zinc-500" role="status">
                      {tx("Chart data last updated")} {formatDateTime(marketChartUpdatedAt)}.
                      {marketChartStale
                        ? ` ${tx("This chart may be outdated.")}`
                        : ""}
                    </p>
                  )}
                </div>
              )}
            </section>
          )}

          {activeTab === "trade-estimator" && (
            <section className="mx-auto max-w-3xl space-y-6">
              <div>
                <h1 className="text-xl font-bold">{tx("Trade Estimator")}</h1>
              </div>
              <div className="space-y-5 rounded-2xl border border-zinc-800 bg-[#12141a] p-5 sm:p-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="trade-action"
                      className="text-xs text-zinc-400"
                    >
                      {tx("Trade type")}
                    </label>
                    <select
                      id="trade-action"
                      value={tradeAction}
                      onChange={(event) => setTradeAction(event.target.value)}
                      className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-white"
                    >
                      {["buy", "sell"].map((action) => (
                        <option key={action} value={action}>
                          {tx(action).replace(/^./, (letter) =>
                            letter.toUpperCase(),
                          )}{" "}
                          {tx("estimate")}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="trade-asset"
                      className="text-xs text-zinc-400"
                    >
                      {tx(tradeAction === "convert" ? "From asset" : "Asset")}
                    </label>
                    <select
                      id="trade-asset"
                      value={selectedAsset.symbol}
                      onChange={(event) => {
                        const asset = PRICED_CRYPTO_ASSETS.find(
                          (candidate) =>
                            candidate.symbol === event.target.value,
                        );
                        if (asset) {
                          setSelectedAsset({
                            symbol: asset.symbol,
                            name: asset.name,
                          });
                          if (
                            asset.symbol === selectedDestinationAsset.symbol
                          ) {
                            const nextDestination = PRICED_CRYPTO_ASSETS.find(
                              (candidate) => candidate.symbol !== asset.symbol,
                            );
                            setSelectedDestinationAsset({
                              symbol: nextDestination.symbol,
                              name: nextDestination.name,
                            });
                          }
                        }
                      }}
                      className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-white"
                    >
                      {PRICED_CRYPTO_ASSETS.map((asset) => (
                        <option
                          key={asset.id}
                          value={asset.symbol}
                          disabled={
                            tradeAction === "convert" &&
                            asset.symbol === selectedDestinationAsset.symbol
                          }
                        >
                          {asset.name} ({asset.symbol})
                        </option>
                      ))}
                    </select>
                  </div>
                  {tradeAction === "convert" && (
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="trade-destination-asset"
                        className="text-xs text-zinc-400"
                      >
                        {tx("To asset")}
                      </label>
                      <select
                        id="trade-destination-asset"
                        value={selectedDestinationAsset.symbol}
                        onChange={(event) => {
                          const asset = PRICED_CRYPTO_ASSETS.find(
                            (candidate) =>
                              candidate.symbol === event.target.value,
                          );
                          if (asset) {
                            setSelectedDestinationAsset({
                              symbol: asset.symbol,
                              name: asset.name,
                            });
                          }
                        }}
                        className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-white"
                      >
                        {PRICED_CRYPTO_ASSETS.map((asset) => (
                          <option
                            key={asset.id}
                            value={asset.symbol}
                            disabled={asset.symbol === selectedAsset.symbol}
                          >
                            {asset.name} ({asset.symbol})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <div>
                  <AssetAmountEntry
                    id="trade-quantity"
                    label="Asset quantity"
                    asset={selectedAsset.symbol}
                    displayCurrency={displayCurrency}
                    assetPrice={usableSelectedAssetPrice}
                    amount={tradeAmount}
                    onAmountChange={setTradeAmount}
                    translate={tx}
                    className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 font-mono text-xs text-white"
                  />
                </div>
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
                  <div className="flex items-center justify-between gap-4 text-xs">
                    <span className="text-zinc-400">
                      {tx("Reference price")}
                    </span>
                    <span className="font-mono text-zinc-200">
                      {formatCurrency(
                        usableSelectedAssetPrice,
                        displayCurrency,
                      )}
                    </span>
                  </div>
                  {tradeAction === "convert" && (
                    <div className="mt-3 flex items-center justify-between gap-4 text-xs">
                      <span className="text-zinc-400">
                        {tx("To asset")} · {selectedDestinationAsset.symbol}
                      </span>
                      <span className="font-mono text-zinc-200">
                        {formatCurrency(
                          usableDestinationAssetPrice,
                          displayCurrency,
                        )}
                      </span>
                    </div>
                  )}
                  <div className="mt-3 flex items-center justify-between gap-4 border-t border-zinc-800 pt-3">
                    <span className="text-zinc-400">
                      {tx(
                        tradeAction === "convert"
                          ? "Estimated receive"
                          : "Estimated value",
                      )}
                    </span>
                    <span
                      aria-live="polite"
                      aria-atomic="true"
                      className="font-mono font-semibold text-zinc-100"
                    >
                      {tradeAction === "convert"
                        ? conversionEstimate === null
                          ? Number.isFinite(parsedTradeAmount) &&
                            parsedTradeAmount > 0
                            ? tx("Price unavailable")
                            : tx("Enter a valid amount")
                          : `${formatAssetAmount(conversionEstimate)} ${selectedDestinationAsset.symbol}`
                        : tradeEstimate === null
                          ? tx("Enter quantity and wait for a price")
                          : formatCurrency(tradeEstimate, displayCurrency)}
                    </span>
                  </div>
                  {pricesUpdatedAt && (
                    <p className="mt-3 text-[10px] text-zinc-500">
                      {tx("Price updated")} {formatDateTime(pricesUpdatedAt)}.
                    </p>
                  )}
                </div>
                {priceError && (
                  <p className="text-xs text-amber-300" role="status">
                    {tx(priceError)}{" "}
                    <button
                      type="button"
                      onClick={() => setPriceRefreshKey((key) => key + 1)}
                      className="underline"
                    >
                      {tx("Retry")}
                    </button>
                  </p>
                )}
              </div>
            </section>
          )}

          {activeTab === "converter" && (
            <section className="mx-auto max-w-3xl space-y-6">
              <div>
                <h1 className="text-xl font-bold">{tx("Converter")}</h1>
                <p className="mt-1 text-xs text-zinc-400">
                  {tx("Convert supported assets at live reference prices. Your CoinMaster balances and transaction history will be updated.")}
                </p>
              </div>

              <div className="space-y-5 rounded-2xl border border-zinc-800 bg-[#12141a] p-5 sm:p-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="space-y-1 text-xs text-zinc-400">
                    <span>{tx("From asset")}</span>
                    <select
                      value={converterFromAsset}
                      disabled={converterSubmitting}
                      onChange={(event) => {
                        setConverterFromAsset(event.target.value);
                        setConverterQuote(null);
                        setConverterQuoteError("");
                        setConverterConfirmationOpen(false);
                        setConverterQuoteLoading(false);
                        setConverterMessage("");
                        if (event.target.value === converterToAsset) {
                          const nextAsset = CONVERTER_ASSETS.find(
                            (asset) => asset.symbol !== event.target.value,
                          );
                          if (nextAsset) setConverterToAsset(nextAsset.symbol);
                        }
                      }}
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-sm text-white disabled:opacity-50"
                    >
                      {CONVERTER_ASSETS.map((asset) => (
                        <option key={asset.symbol} value={asset.symbol}>
                          {asset.name} ({asset.symbol})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs text-zinc-400">
                    <span>{tx("To asset")}</span>
                    <select
                      value={converterToAsset}
                      disabled={converterSubmitting}
                      onChange={(event) => {
                        setConverterToAsset(event.target.value);
                        setConverterQuote(null);
                        setConverterQuoteError("");
                        setConverterConfirmationOpen(false);
                        setConverterQuoteLoading(false);
                        setConverterMessage("");
                      }}
                      className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-sm text-white disabled:opacity-50"
                    >
                      {CONVERTER_ASSETS.filter(
                        (asset) => asset.symbol !== converterFromAsset,
                      ).map((asset) => (
                        <option key={asset.symbol} value={asset.symbol}>
                          {asset.name} ({asset.symbol})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block space-y-1 text-xs text-zinc-400">
                  <span>{tx("Amount to convert")} · {converterFromAsset}</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={converterAmount}
                    disabled={converterSubmitting}
                    onChange={(event) => {
                      setConverterAmount(event.target.value);
                      setConverterQuote(null);
                      setConverterQuoteError("");
                      setConverterConfirmationOpen(false);
                      setConverterQuoteLoading(false);
                      setConverterMessage("");
                    }}
                    placeholder="0.00"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-3 font-mono text-sm text-white disabled:opacity-50"
                  />
                </label>

                {converterQuoteLoading && (
                  <p className="text-xs text-zinc-400" role="status">
                    {tx("Refreshing live conversion quote…")}
                  </p>
                )}
                {converterQuote && (
                  <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex items-center justify-between gap-4 text-xs">
                      <span className="text-zinc-400">{tx("Estimated receive")}</span>
                      <span className="font-mono font-semibold text-white">
                        {formatAssetAmount(converterQuote.netAmount)} {converterToAsset}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 text-xs">
                      <span className="text-zinc-400">{tx("Estimated fee")} (0.25%)</span>
                      <span className="font-mono text-zinc-200">
                        {formatAssetAmount(converterQuote.feeAmount)} {converterToAsset}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 border-t border-zinc-800 pt-3 text-xs">
                      <span className="text-zinc-400">
                        1 {converterFromAsset} = {formatAssetAmount(converterQuote.rate)} {converterToAsset}
                      </span>
                      <span className="text-zinc-500">
                        {tx("Quote updated")} {formatDateTime(converterQuote.updatedAt)}
                      </span>
                    </div>
                  </div>
                )}
                {converterQuoteError && (
                  <p className="text-xs text-amber-300" role="alert">
                    {converterQuoteError}
                  </p>
                )}
                {converterMessage && (
                  <p className="text-xs text-emerald-300" role="status">
                    {converterMessage}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={
                      !converterQuote ||
                      converterQuoteLoading ||
                      converterSubmitting ||
                      Number(converterAmount) <= 0
                    }
                    onClick={() => setConverterConfirmationOpen(true)}
                    className="rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {tx("Review conversion")}
                  </button>
                  <button
                    type="button"
                    disabled={converterQuoteLoading || converterSubmitting}
                    onClick={() => {
                      setConverterQuote(null);
                      setConverterQuoteError("");
                      setConverterQuoteRefreshKey((key) => key + 1);
                    }}
                    className="rounded-lg border border-zinc-700 px-4 py-2.5 text-xs text-zinc-300 disabled:opacity-50"
                  >
                    {tx("Refresh quote")}
                  </button>
                </div>

                {converterConfirmationOpen && converterQuote && (
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="converter-confirmation-title"
                    className="space-y-4 rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-4"
                  >
                    <h2 id="converter-confirmation-title" className="font-semibold text-white">
                      {tx("Confirm conversion")}
                    </h2>
                    <p className="text-xs leading-relaxed text-zinc-300">
                      {formatAssetAmount(converterQuote.amount)} {converterFromAsset} →{" "}
                      {formatAssetAmount(converterQuote.netAmount)} {converterToAsset}.{" "}
                      {tx("The displayed fee is deducted from the converted amount.")}
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      {tx("Your balances and transaction records will be updated. No external transfer will occur.")}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={converterSubmitting}
                        onClick={handleConverterSubmit}
                        className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 disabled:opacity-50"
                      >
                        {converterSubmitting ? tx("Converting…") : tx("Confirm conversion")}
                      </button>
                      <button
                        type="button"
                        disabled={converterSubmitting}
                        onClick={() => setConverterConfirmationOpen(false)}
                        className="rounded-lg border border-zinc-700 px-4 py-2 text-xs text-zinc-300 disabled:opacity-50"
                      >
                        {tx("Cancel")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {activeTab === "bot-trading" && (
            <section className="mx-auto max-w-7xl space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="text-xl font-bold">{tx("Automated Bot")}</h1>
                  <p className="mt-1 text-xs text-zinc-400">
                    {tx("Server-authorized positions using approved virtual trading capital")}
                  </p>
                </div>
                {botLoading && (
                  <span className="text-xs text-zinc-400" role="status">
                    {tx("Loading…")}
                  </span>
                )}
              </div>

              {botError && (
                <p className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-xs text-rose-200" role="alert">
                  {tx(botError)}
                </p>
              )}
              {botMessage && (
                <p className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-4 text-xs text-blue-200" role="status">
                  {tx(botMessage)}
                </p>
              )}

              {botStatus ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                      ["Bot status", botStatus.bot?.state],
                      ["Effective plan", botStatus.subscription?.effective_plan],
                      ["Allocated capital", formatCurrency(Number(botStatus.trading_account?.highest_capital_allocation || 0), "USD")],
                      ["Realized P&L", formatCurrency(Number(botStatus.bot?.realized_pnl || 0), "USD")],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-xl border border-zinc-800 bg-[#12141a] p-4">
                        <p className="text-[10px] uppercase tracking-wide text-zinc-500">{tx(label)}</p>
                        <p className="mt-2 text-sm font-semibold text-zinc-100">
                          {typeof value === "string" && ["running", "paused", "stopped", "free", "starter", "pro", "advanced"].includes(value)
                            ? tx(value[0].toUpperCase() + value.slice(1))
                            : value}
                        </p>
                      </div>
                    ))}
                  </div>

                  {botStatus.bot?.pause_reason && (
                    <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200">
                      {tx("Pause reason")}: {tx(botStatus.bot.pause_reason)}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleBotControl("start")}
                      disabled={botBusy || botStatus.bot?.state === "running" || botStatus.subscription?.effective_plan === "free"}
                      className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {tx("Start")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBotControl("pause")}
                      disabled={botBusy || botStatus.bot?.state === "paused"}
                      className="rounded-lg border border-amber-500/40 px-4 py-2 text-xs font-medium text-amber-200 disabled:opacity-50"
                    >
                      {tx("Pause")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBotControl("stop")}
                      disabled={botBusy || botStatus.bot?.state === "stopped"}
                      className="rounded-lg border border-rose-500/40 px-4 py-2 text-xs font-medium text-rose-200 disabled:opacity-50"
                    >
                      {tx("Stop")}
                    </button>
                  </div>

                  <form
                    onSubmit={handleBotConfigSubmit}
                    className="space-y-4 rounded-2xl border border-zinc-800 bg-[#12141a] p-5"
                  >
                    <h2 className="font-semibold">{tx("Starting strategy rules")}</h2>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {[
                        ["fast_ema_period", "Fast EMA periods", "2", "50", "1"],
                        ["slow_ema_period", "Slow EMA periods", "3", "100", "1"],
                        ["stop_loss_pct", "Stop-loss percent", "0.1", "2", "0.1"],
                        ["take_profit_pct", "Take-profit percent", "0.1", "4", "0.1"],
                        ["risk_per_trade_pct", "Risk per trade percent", "0.1", "1", "0.1"],
                        ["daily_loss_pause_pct", "Daily loss pause percent", "0.1", "3", "0.1"],
                        ["abnormal_move_pct", "Abnormal move threshold percent", "0.1", "10", "0.1"],
                      ].map(([key, label, min, max, step]) => (
                        <label key={key} className="space-y-1 text-[11px] text-zinc-400">
                          <span>{tx(label)}</span>
                          <input
                            type="number"
                            min={min}
                            max={max}
                            step={step}
                            required
                            value={String(
                              botConfigDraft[key] ??
                                botStatus.bot?.[key] ??
                                BOT_CONFIG_DEFAULTS[key],
                            )}
                            onChange={(event) =>
                              setBotConfigDraft((current) => ({
                                ...current,
                                [key]: event.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
                          />
                        </label>
                      ))}
                      <div className="space-y-1 text-[11px] text-zinc-400">
                        <span className="block">{tx("Timeframe")}</span>
                        <p className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-zinc-200">{tx("1 hour (fixed)")}</p>
                      </div>
                      <div className="space-y-1 text-[11px] text-zinc-400">
                        <span className="block">{tx("Maximum positions")}</span>
                        <p className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-zinc-200">{botStatus.bot?.max_positions || 0} · {tx("determined by plan")}</p>
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={botConfigSaving}
                      className="rounded-lg border border-blue-500/40 px-4 py-2 text-xs font-medium text-blue-200 disabled:opacity-50"
                    >
                      {botConfigSaving ? tx("Saving…") : tx("Save strategy settings")}
                    </button>
                    <p className="mt-3 text-[10px] leading-5 text-zinc-500">
                      {tx("Proposed starting rules are configurable but have not been backtested or enabled for autonomous operation. No external exchange or real-money order is connected.")}
                    </p>
                  </form>

                  <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                    <h2 className="font-semibold">{tx("Open positions")}</h2>
                    {botStatus.open_trades?.length ? (
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full min-w-[780px] text-left text-xs">
                          <thead className="text-zinc-500">
                            <tr className="border-b border-zinc-800">
                              <th className="px-3 py-2">{tx("Asset")}</th>
                              <th className="px-3 py-2 text-right">{tx("Entry")}</th>
                              <th className="px-3 py-2 text-right">{tx("Current")}</th>
                              <th className="px-3 py-2 text-right">{tx("Stop")}</th>
                              <th className="px-3 py-2 text-right">{tx("Target")}</th>
                              <th className="px-3 py-2 text-right">{tx("Unrealized P&L")}</th>
                              <th className="px-3 py-2 text-right">{tx("Action")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-800/70">
                            {botStatus.open_trades.map((trade) => (
                              <tr key={trade.trade_id}>
                                <td className="px-3 py-3">
                                  <p className="font-semibold text-zinc-100">{trade.coin_symbol}</p>
                                  <p className="mt-1 text-zinc-500">{trade.coin_id}</p>
                                </td>
                                <td className="px-3 py-3 text-right font-mono">{formatCurrency(Number(trade.entry_price), "USD")}</td>
                                <td className="px-3 py-3 text-right font-mono">{formatCurrency(Number(trade.current_price || trade.entry_price), "USD")}</td>
                                <td className="px-3 py-3 text-right font-mono">{formatCurrency(Number(trade.stop_loss_price), "USD")}</td>
                                <td className="px-3 py-3 text-right font-mono">{formatCurrency(Number(trade.take_profit_price), "USD")}</td>
                                <td className={`px-3 py-3 text-right font-mono ${Number(trade.unrealized_pnl) >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                  {formatCurrency(Number(trade.unrealized_pnl), "USD")}
                                </td>
                                <td className="px-3 py-3 text-right">
                                  <button
                                    type="button"
                                    onClick={() => void handleCloseBotTrade(trade)}
                                    disabled={botBusy}
                                    className="rounded-lg border border-rose-500/40 px-3 py-2 text-[11px] text-rose-200 disabled:opacity-50"
                                  >
                                    {tx("Close")}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="mt-3 text-xs text-zinc-500">{tx("No open positions")}</p>
                    )}
                  </div>

                  <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                    <h2 className="font-semibold">{tx("Trading history")}</h2>
                    {botStatus.history?.length ? (
                      <div className="mt-3 divide-y divide-zinc-800/70">
                        {botStatus.history.slice(0, 20).map((trade) => (
                          <div key={trade.trade_id} className="grid gap-2 py-3 text-xs sm:grid-cols-[1fr_1fr_1fr]">
                            <div>
                              <p className="font-medium text-zinc-200">{trade.coin_symbol}</p>
                              <p className="mt-1 text-zinc-500">{trade.close_reason?.replaceAll("_", " ")}</p>
                            </div>
                            <p className="text-zinc-400">{formatDateTime(trade.closed_at)}</p>
                            <p className={`sm:text-right font-mono ${Number(trade.realized_pnl) >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                              {formatCurrency(Number(trade.realized_pnl), "USD")}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-3 text-xs text-zinc-500">{tx("No closed bot trades")}</p>
                    )}
                  </div>
                </>
              ) : (
                <p className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5 text-xs text-zinc-400">
                  {botLoading ? tx("Loading…") : tx("Bot status is unavailable")}
                </p>
              )}
            </section>
          )}

          {activeTab === "transactions" && (
            <section className="mx-auto max-w-7xl space-y-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h1 className="text-xl font-bold">
                    {tx("Transaction History")}
                  </h1>
                  <p className="mt-1 text-xs text-zinc-400">
                    {tx("Account transactions ordered from newest to oldest.")}
                  </p>
                  {transactionsHaveMore && (
                    <p className="mt-1 text-[11px] text-zinc-500">
                      {tx("Showing transactions loaded so far.")}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label
                      htmlFor="transaction-type-filter"
                      className="block text-[10px] text-zinc-400"
                    >
                      {tx("Type")}
                    </label>
                    <select
                      id="transaction-type-filter"
                      value={transactionTypeFilter}
                      onChange={(event) =>
                        setTransactionTypeFilter(event.target.value)
                      }
                      className="mt-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-white"
                    >
                      <option value="all">{tx("All types")}</option>
                      {transactionTypes.map((type) => (
                        <option key={tx(type)} value={type}>
                          {tx(type.replaceAll("_", " "))}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={refreshAccountActivity}
                    disabled={transactionsLoading}
                    className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {transactionsLoading
                      ? tx("Refreshing…")
                      : tx("Refresh history")}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportTransactionsCsv}
                    disabled={transactions.length === 0}
                    className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {tx("Export loaded CSV")}
                  </button>
                </div>
              </div>
              {csvExportError && (
                <p className="text-xs text-rose-300" role="alert">
                  {tx(csvExportError)}
                </p>
              )}

              {transactionsError ? (
                <div
                  className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-5 text-xs text-rose-200"
                  role="alert"
                >
                  <p>{tx(transactionsError)}</p>
                  <button
                    type="button"
                    onClick={refreshAccountActivity}
                    className="mt-3 underline"
                  >
                    {tx("Retry transaction history")}
                  </button>
                </div>
              ) : transactionsLoading && transactions.length === 0 ? (
                <p
                  className="rounded-2xl border border-zinc-800 bg-[#12141a] p-8 text-center text-sm text-zinc-400"
                  role="status"
                >
                  {tx("Loading transaction history…")}
                </p>
              ) : transactions.length === 0 &&
                transactionTypeFilter !== "all" ? (
                <p className="rounded-2xl border border-zinc-800 bg-[#12141a] p-8 text-center text-sm text-zinc-400">
                  {tx("No transactions match this type.")}
                </p>
              ) : transactions.length === 0 ? (
                <p className="rounded-2xl border border-zinc-800 bg-[#12141a] p-8 text-center text-sm text-zinc-400">
                  {tx("No transaction records are available for this account.")}
                </p>
              ) : visibleTransactions.length === 0 ? (
                <p className="rounded-2xl border border-zinc-800 bg-[#12141a] p-8 text-center text-sm text-zinc-400">
                  {tx("No transactions match this type.")}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-[#12141a]">
                  <table className="w-full min-w-[720px] text-left text-xs">
                    <thead className="text-zinc-500">
                      <tr className="border-b border-zinc-800">
                        <th className="px-4 py-3 font-medium">{tx("Type")}</th>
                        <th className="px-4 py-3 text-right font-medium">
                          {tx("Amount")}
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          {tx("Status")}
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          {tx("Date")}
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          {tx("Reference")}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/70">
                      {visibleTransactions.map((transaction) => {
                        const isExpanded =
                          expandedTransactionId === transaction.id;
                        const dateValue = Date.parse(transaction.created_at);
                        const formattedDate = Number.isNaN(dateValue)
                          ? tx("Date unavailable")
                          : formatDateTime(dateValue);
                        const detailsId = `transaction-details-${transaction.id}`;

                        return (
                          <React.Fragment key={transaction.id}>
                            <tr>
                              <td className="px-4 py-4 font-medium capitalize text-zinc-200">
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  aria-controls={detailsId}
                                  aria-label={tx(
                                    isExpanded
                                      ? "Hide transaction details"
                                      : "Expand transaction details",
                                  )}
                                  onClick={() =>
                                    setExpandedTransactionId(
                                      isExpanded ? null : transaction.id,
                                    )
                                  }
                                  className="inline-flex items-center gap-2 text-left hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400"
                                >
                                  {tx(transaction.type.replaceAll("_", " "))}
                                  <ChevronDown
                                    aria-hidden="true"
                                    className={`h-3.5 w-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                                  />
                                </button>
                              </td>
                              <td className="px-4 py-4 text-right font-mono text-zinc-200">
                                {formatTransactionAmount(transaction)}{" "}
                                <span className="text-zinc-400">
                                  {transaction.currency}
                                </span>
                              </td>
                              <td className="px-4 py-4 text-right">
                                {renderTransactionStatusBadge(
                                  transaction.status,
                                  tx,
                                  transaction.type === "deposit" &&
                                    transaction.status === "pending",
                                )}
                              </td>
                              <td className="px-4 py-4 text-right text-zinc-400">
                                {formattedDate}
                              </td>
                              <td
                                className="px-4 py-4 text-right font-mono text-zinc-500"
                                title={transaction.id}
                              >
                                {transaction.id.slice(0, 8)}
                              </td>
                            </tr>
                            <tr id={detailsId} hidden={!isExpanded}>
                              <td
                                colSpan={5}
                                className="border-t border-zinc-800/70 bg-zinc-900/40 px-4 py-4"
                              >
                                <div className="grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
                                  <div>
                                    <p className="text-zinc-500">
                                      {tx("Transaction details")}
                                    </p>
                                    <p className="mt-1 font-medium capitalize text-zinc-200">
                                      {tx(
                                        transaction.type.replaceAll("_", " "),
                                      )}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-zinc-500">
                                      {tx("Asset")}
                                    </p>
                                    <p className="mt-1 font-mono text-zinc-200">
                                      {formatTransactionAmount(transaction)}{" "}
                                      {transaction.currency}
                                    </p>
                                  </div>
                                  {transaction.type === "deposit" &&
                                    transaction.gross_amount !== null &&
                                    transaction.gross_amount !== undefined &&
                                    Number.isFinite(
                                      Number(transaction.gross_amount),
                                    ) &&
                                    Number.isFinite(
                                      Number(transaction.fee_amount),
                                    ) &&
                                    Number.isFinite(
                                      Number(transaction.net_amount),
                                    ) && (
                                      <>
                                        <div>
                                          <p className="text-zinc-500">
                                            {tx("Deposit amount")}
                                          </p>
                                          <p className="mt-1 font-mono text-zinc-200">
                                            {formatFinancialAmount(
                                              transaction.gross_amount,
                                            )}{" "}
                                            {transaction.currency}
                                          </p>
                                        </div>
                                        <div>
                                          <p className="text-zinc-500">
                                            {tx("CoinMaster processing fee")}
                                            {transaction.fee_percent !== null &&
                                              transaction.fee_percent !==
                                                undefined &&
                                              Number.isFinite(
                                                Number(
                                                  transaction.fee_percent,
                                                ),
                                              ) &&
                                              ` (${formatNumber(
                                                Number(
                                                  transaction.fee_percent,
                                                ),
                                                appLocale,
                                                {
                                                  maximumFractionDigits: 4,
                                                },
                                              )}%)`}
                                          </p>
                                          <p className="mt-1 font-mono text-zinc-200">
                                            {formatFinancialAmount(
                                              transaction.fee_amount,
                                            )}{" "}
                                            {transaction.currency}
                                          </p>
                                        </div>
                                        <div>
                                          <p className="text-zinc-500">
                                            {tx("Net deposit amount")}
                                          </p>
                                          <p className="mt-1 font-mono text-zinc-200">
                                            {formatFinancialAmount(
                                              transaction.net_amount,
                                            )}{" "}
                                            {transaction.currency}
                                          </p>
                                        </div>
                                      </>
                                    )}
                                  {transaction.type === "deposit" &&
                                    transaction.network && (
                                      <div>
                                        <p className="text-zinc-500">
                                          {tx("Network")}
                                        </p>
                                        <p className="mt-1 text-zinc-200">
                                          {transaction.network}
                                        </p>
                                      </div>
                                    )}
                                  {transaction.type === "deposit" &&
                                    transaction.destination_address && (
                                      <div className="sm:col-span-2">
                                        <p className="text-zinc-500">
                                          {tx("Deposit address")}
                                        </p>
                                        <div className="mt-1 flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
                                          <p className="min-w-0 break-all font-mono text-zinc-200">
                                            {transaction.destination_address}
                                          </p>
                                          <AddressCopyButton
                                            address={
                                              transaction.destination_address
                                            }
                                            translate={tx}
                                          />
                                        </div>
                                      </div>
                                    )}
                                  {transaction.type === "withdrawal" &&
                                    transaction.gross_amount !== null &&
                                    transaction.gross_amount !== undefined &&
                                    Number.isFinite(
                                      Number(transaction.fee_amount),
                                    ) &&
                                    Number.isFinite(
                                      Number(transaction.net_amount),
                                    ) && (
                                      <>
                                        <div>
                                          <p className="text-zinc-500">
                                            {tx("Withdrawal amount")}
                                          </p>
                                          <p className="mt-1 font-mono text-zinc-200">
                                            {formatFinancialAmount(
                                              transaction.gross_amount,
                                            )}{" "}
                                            {transaction.currency}
                                          </p>
                                        </div>
                                        <div>
                                          <p className="text-zinc-500">
                                            {tx(
                                              "CoinMaster withdrawal fee (0%)",
                                            )}
                                          </p>
                                          <p className="mt-1 font-mono text-zinc-200">
                                            {formatFinancialAmount(
                                              transaction.fee_amount,
                                            )}{" "}
                                            {transaction.currency}
                                          </p>
                                        </div>
                                        <div>
                                          <p className="text-zinc-500">
                                            {tx("Net withdrawal amount")}
                                          </p>
                                          <p className="mt-1 font-mono text-zinc-200">
                                            {formatFinancialAmount(
                                              transaction.net_amount,
                                            )}{" "}
                                            {transaction.currency}
                                          </p>
                                        </div>
                                      </>
                                    )}
                                  {transaction.type === "conversion" && (
                                    <>
                                      <div>
                                        <p className="text-zinc-500">
                                          {tx("Converted from")}
                                        </p>
                                        <p className="mt-1 font-mono text-zinc-200">
                                          {formatAssetAmount(transaction.from_amount)}{" "}
                                          {transaction.from_asset}
                                        </p>
                                      </div>
                                      {Number.isFinite(
                                        Number(transaction.gross_amount),
                                      ) &&
                                        Number.isFinite(
                                          Number(transaction.fee_amount),
                                        ) && (
                                          <>
                                            <div>
                                              <p className="text-zinc-500">
                                                {tx("Conversion fee")}
                                              </p>
                                              <p className="mt-1 font-mono text-zinc-200">
                                                {formatAssetAmount(transaction.fee_amount)}{" "}
                                                {transaction.currency}
                                              </p>
                                            </div>
                                            <div>
                                              <p className="text-zinc-500">
                                                {tx("Gross converted amount")}
                                              </p>
                                              <p className="mt-1 font-mono text-zinc-200">
                                                {formatAssetAmount(transaction.gross_amount)}{" "}
                                                {transaction.currency}
                                              </p>
                                            </div>
                                          </>
                                        )}
                                      {transaction.quote_updated_at && (
                                        <div>
                                          <p className="text-zinc-500">
                                            {tx("Quote updated")}
                                          </p>
                                          <p className="mt-1 text-zinc-200">
                                            {formatDateTime(transaction.quote_updated_at)}
                                          </p>
                                        </div>
                                      )}
                                    </>
                                  )}
                                  <div>
                                    <p className="text-zinc-500">
                                      {tx("Status")}
                                    </p>
                                    <div className="mt-1">
                                      {renderTransactionStatusBadge(
                                        transaction.status,
                                        tx,
                                        transaction.type === "deposit" &&
                                          transaction.status === "pending",
                                      )}
                                    </div>
                                  </div>
                                  <div>
                                    <p className="text-zinc-500">
                                      {tx("Transaction date")}
                                    </p>
                                    <p className="mt-1 text-zinc-200">
                                      {formattedDate}
                                    </p>
                                  </div>
                                  <div className="sm:col-span-2">
                                    <p className="text-zinc-500">
                                      {tx("Transaction ID")}
                                    </p>
                                    <code className="mt-1 block break-all text-zinc-200">
                                      {transaction.id}
                                    </code>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {transactionsMoreError && (
                <div
                  className="flex flex-col gap-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-xs text-rose-200 sm:flex-row sm:items-center sm:justify-between"
                  role="alert"
                >
                  <p>{tx(transactionsMoreError)}</p>
                  <button
                    type="button"
                    onClick={loadMoreTransactions}
                    disabled={transactionsLoading || transactionsLoadingMore}
                    className="underline disabled:opacity-50"
                  >
                    {tx("Load more transactions")}
                  </button>
                </div>
              )}
              {transactionsHaveMore && !transactionsError && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={loadMoreTransactions}
                    disabled={transactionsLoading || transactionsLoadingMore}
                    className="rounded-xl border border-zinc-700 bg-zinc-900 px-5 py-3 text-xs font-medium text-zinc-200 transition-colors hover:border-blue-500/50 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {transactionsLoadingMore
                      ? tx("Loading more transactions…")
                      : tx("Load more transactions")}
                  </button>
                </div>
              )}
              {!transactionsHaveMore &&
                transactions.length > 0 &&
                !transactionsError && (
                  <p className="text-center text-[11px] text-zinc-500">
                    {tx(
                      "You have reached the end of your transaction history.",
                    )}
                  </p>
                )}
            </section>
          )}

          {activeTab === "portfolio" && (
            <section className="mx-auto max-w-7xl space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="text-xl font-bold">{tx("Portfolio")}</h1>
                  <p className="mt-1 text-xs text-zinc-400">
                    {tx(
                      "Live holdings with USD cost basis, P&L, and daily portfolio snapshots.",
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setPortfolioRefreshKey((key) => key + 1)}
                    disabled={portfolioLoading}
                    className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {portfolioLoading ? tx("Refreshing…") : tx("Refresh")}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPortfolioCsv}
                    disabled={pricedPortfolioAssets.length === 0}
                    className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {tx("Export portfolio CSV")}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPortfolioHistoryCsv}
                    disabled={!portfolioData?.history?.length}
                    className="rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {tx("Export performance CSV")}
                  </button>
                </div>
              </div>
              {portfolioUpdatedAt && (
                <p className="text-[10px] text-zinc-500" role="status">
                  {tx("Portfolio prices updated")}{" "}
                  {formatDateTime(portfolioUpdatedAt)}
                  {portfolioStale
                    ? ` · ${tx("Prices may be outdated; P&L is not refreshed.")}`
                    : ""}
                </p>
              )}
              {portfolioError && (
                <p className="text-xs text-rose-300" role="alert">
                  {tx(portfolioError)}
                </p>
              )}
              {portfolioBasisMessage && (
                <p className="text-xs text-emerald-300" role="status">
                  {tx(portfolioBasisMessage)}
                </p>
              )}
              {csvExportError && (
                <p className="text-xs text-rose-300" role="alert">
                  {tx(csvExportError)}
                </p>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                  <p className="text-xs text-zinc-500">
                    {tx("Total priced value")}
                  </p>
                  <p className="mt-2 text-2xl font-bold">
                    {walletBalances.length
                      ? formatCurrency(totalWalletValue, displayCurrency)
                      : "—"}
                  </p>
                  {unpricedWalletCount > 0 && (
                    <p className="mt-2 text-[10px] text-amber-300">
                      {unpricedWalletCount}{" "}
                      {tx(unpricedWalletCount === 1 ? "asset" : "assets")}{" "}
                      {tx("excluded because a price is unavailable.")}
                    </p>
                  )}
                </div>
                <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                  <p className="text-xs text-zinc-500">
                    {tx("Valuation currency")}
                  </p>
                  <p className="mt-2 text-2xl font-bold">{displayCurrency}</p>
                  <p className="mt-2 text-[10px] text-zinc-500">
                    {pricesUpdatedAt
                      ? `${tx("Prices updated")} ${formatDateTime(pricesUpdatedAt)}.`
                      : tx("Waiting for public price data.")}
                  </p>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  [
                    "Cost basis (USD)",
                    portfolioData?.cost_basis_usd,
                  ],
                  [
                    "Unrealized P&L (USD)",
                    portfolioData?.unrealized_pnl_usd,
                  ],
                  [
                    "Realized P&L (USD)",
                    portfolioData?.realized_pnl_usd,
                  ],
                ].map(([label, amount]) => (
                  <div
                    key={label}
                    className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5"
                  >
                    <p className="text-xs text-zinc-500">{tx(label)}</p>
                    <p className="mt-2 text-xl font-bold">
                      {amount == null
                        ? tx("Unavailable until cost basis is complete.")
                        : formatCurrency(Number(amount), "USD")}
                    </p>
                  </div>
                ))}
              </div>
              {portfolioData && (
                <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-semibold">
                        {tx("Portfolio performance")}
                      </h2>
                      <p className="mt-1 text-[10px] text-zinc-500">
                        {tx("Daily USD snapshots; new snapshots are captured at most once every 23 hours.")}
                      </p>
                    </div>
                    {portfolioData.snapshot_at && (
                      <p className="text-[10px] text-zinc-500">
                        {tx("Snapshot checked")}{" "}
                        {formatDateTime(portfolioData.snapshot_at)}
                      </p>
                    )}
                  </div>
                  {portfolioHistory.length > 1 ? (
                    <div className="mt-4 h-40 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2">
                      <svg
                        viewBox="0 0 600 120"
                        role="img"
                        aria-label={tx("Daily portfolio value performance in USD")}
                        className="h-full w-full"
                        preserveAspectRatio="none"
                      >
                        <polyline
                          points={portfolioHistoryPolyline}
                          fill="none"
                          stroke="#60a5fa"
                          strokeWidth="2"
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    </div>
                  ) : (
                    <p className="mt-4 text-xs text-zinc-500">
                      {tx("Performance history will appear after at least two daily snapshots.")}
                    </p>
                  )}
                  {!portfolioData.pricing_complete && (
                    <p className="mt-3 text-xs text-amber-300">
                      {tx("Some holdings are missing fresh prices; this snapshot is incomplete.")}
                    </p>
                  )}
                  {!portfolioData.basis_complete && (
                    <p className="mt-2 text-xs text-amber-300">
                      {tx("Set a cost basis for each holding to calculate complete unrealized P&L.")}
                    </p>
                  )}
                  {!portfolioData.realized_basis_complete && (
                    <p className="mt-2 text-xs text-amber-300">
                      {tx("Some prior conversions have unknown basis, so total realized P&L is incomplete.")}
                    </p>
                  )}
                </div>
              )}
              {walletError && (
                <p className="text-xs text-rose-300" role="alert">
                  {tx(walletError)}
                </p>
              )}
              {walletLoading && walletBalances.length === 0 ? (
                <p className="text-xs text-zinc-400" role="status">
                  {tx("Loading portfolio…")}
                </p>
              ) : walletBalances.length === 0 ? (
                <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-6 text-sm text-zinc-400">
                  {tx("No wallet holdings are available for this account.")}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-[#12141a]">
                  <table className="w-full min-w-[1040px] text-left text-xs">
                    <thead className="text-zinc-500">
                      <tr className="border-b border-zinc-800">
                        <th className="px-4 py-3 font-medium">{tx("Asset")}</th>
                        <th className="px-4 py-3 text-right font-medium">
                          {tx("Quantity")}
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          {tx("Unit price")}
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          {tx("Value")}
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          {tx("Allocation")}
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          {tx("Cost basis USD")}
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          {tx("Unrealized P&L USD")}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/70">
                      {pricedPortfolioAssets.map((asset) => {
                        const accounting = portfolioData?.holdings?.find(
                          (holding) => holding.asset === asset.asset,
                        );
                        return (
                        <tr key={asset.asset}>
                          <td className="px-4 py-4 font-semibold">
                            {asset.asset}
                          </td>
                          <td className="px-4 py-4 text-right font-mono">
                            {formatAssetAmount(asset.balance)}
                          </td>
                          <td className="px-4 py-4 text-right font-mono text-zinc-300">
                            {Number.isFinite(asset.price)
                              ? formatCurrency(asset.price, displayCurrency)
                              : tx("Unavailable")}
                          </td>
                          <td className="px-4 py-4 text-right font-mono">
                            {asset.value === null
                              ? tx("Unavailable")
                              : formatCurrency(asset.value, displayCurrency)}
                          </td>
                          <td className="px-4 py-4 text-right text-zinc-400">
                            {asset.allocation === null
                              ? "—"
                              : `${formatNumber(asset.allocation, appLocale, {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}%`}
                          </td>
                          <td className="px-4 py-4 text-right">
                            <p className="font-mono text-zinc-200">
                              {accounting?.basis_known
                                ? formatCurrency(
                                    Number(accounting.cost_basis_usd || 0),
                                    "USD",
                                  )
                                : tx("Not set / needs review")}
                            </p>
                            <form
                              onSubmit={(event) =>
                                handlePortfolioBasisSubmit(event, asset.asset)
                              }
                              className="mt-2 flex items-center justify-end gap-2"
                            >
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={portfolioBasisDrafts[asset.asset] || ""}
                                onChange={(event) =>
                                  setPortfolioBasisDrafts((drafts) => ({
                                    ...drafts,
                                    [asset.asset]: event.target.value,
                                  }))
                                }
                                placeholder={tx("Total USD basis")}
                                aria-label={`${tx("Total USD cost basis for")} ${asset.asset}`}
                                disabled={portfolioBasisSavingAsset === asset.asset}
                                className="w-32 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-right text-[10px] text-white"
                              />
                              <button
                                type="submit"
                                disabled={
                                  !portfolioBasisDrafts[asset.asset] ||
                                  portfolioBasisSavingAsset === asset.asset
                                }
                                className="rounded border border-zinc-700 px-2 py-1 text-[10px] text-zinc-300 disabled:opacity-50"
                              >
                                {portfolioBasisSavingAsset === asset.asset
                                  ? tx("Saving…")
                                  : tx("Set")}
                              </button>
                            </form>
                          </td>
                          <td className="px-4 py-4 text-right font-mono">
                            {accounting?.unrealized_pnl_usd == null
                              ? tx("Unavailable")
                              : formatCurrency(
                                  Number(accounting.unrealized_pnl_usd),
                                  "USD",
                                )}
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {["watchlist", "market-alerts"].includes(activeTab) && (
            <section className="mx-auto max-w-7xl space-y-6">
              <div>
                <h1 className="text-xl font-bold">
                  {tx(activeTab === "watchlist" ? "Watchlist" : "Market Alerts")}
                </h1>
                <p className="mt-1 text-xs text-zinc-400">
                  {tx(
                    activeTab === "watchlist"
                      ? "Follow public cryptocurrency prices."
                      : "Create price thresholds and control how alerts are delivered.",
                  )}
                </p>
              </div>

              {watchlistError && (
                <div
                  className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs text-amber-200"
                  role="alert"
                >
                  <p>{tx(watchlistError)}</p>
                  <button
                    type="button"
                    onClick={
                      watchlistSavePending
                        ? retryWatchlistSave
                        : retryWatchlistLoad
                    }
                    disabled={watchlistSaving || watchlistLoading}
                    className="mt-2 underline disabled:opacity-50"
                  >
                    {watchlistSavePending
                      ? tx("Retry save")
                      : tx("Retry loading settings")}
                  </button>
                </div>
              )}
              {watchlistLoading && (
                <p
                  className="rounded-xl border border-zinc-800 bg-[#12141a] p-4 text-xs text-zinc-400"
                  role="status"
                >
                  {tx("Loading your saved watchlist and price alerts…")}
                </p>
              )}
              {watchlistUsingBrowserFallback && (
                <p
                  className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200"
                  role="status"
                >
                  {tx(
                    "These settings are from this browser only. Editing is paused until account settings can be loaded, to avoid overwriting data saved on another device.",
                  )}
                </p>
              )}

              {activeTab === "watchlist" && (
                <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                <h2 className="font-semibold">{tx("Assets")}</h2>
                <div className="mt-4 flex flex-wrap gap-2">
                  {WATCHLIST_ASSETS.map((asset) => {
                    const isWatched = watchlistSymbols.includes(asset.symbol);
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => toggleWatchlistAsset(asset.symbol)}
                        disabled={
                          !user?.id ||
                          watchlistOwnerId !== user.id ||
                          watchlistLoading ||
                          watchlistSaving ||
                          Boolean(watchlistError) ||
                          !priceCurrencyCodes.includes(displayCurrency)
                        }
                        aria-pressed={isWatched}
                        className={`rounded-lg border px-3 py-2 text-xs transition ${
                          isWatched
                            ? "border-blue-500/40 bg-blue-500/10 text-blue-200"
                            : "border-zinc-700 text-zinc-400 hover:bg-zinc-800"
                        }`}
                      >
                        {isWatched ? "★ " : "+ "}
                        {asset.symbol}
                      </button>
                    );
                  })}
                </div>

                {!watchlistLoading &&
                !watchlistError &&
                watchlistSymbols.length === 0 ? (
                  <p className="mt-5 text-xs text-zinc-500">
                    {tx(
                      "Choose assets above to add them to your account watchlist.",
                    )}
                  </p>
                ) : watchlistSymbols.length > 0 ? (
                  <div className="mt-5 overflow-x-auto">
                    <table className="w-full min-w-[520px] text-left text-xs">
                      <thead className="text-zinc-500">
                        <tr className="border-b border-zinc-800">
                          <th className="py-3 font-medium">{tx("Asset")}</th>
                          <th className="py-3 text-right font-medium">
                            {tx("Price")}
                          </th>
                          <th className="py-3 text-right font-medium">
                            {tx("24h change")}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/70">
                        {watchlistSymbols.map((symbol) => {
                          const asset = WATCHLIST_ASSETS.find(
                            (candidate) => candidate.symbol === symbol,
                          );
                          const quote =
                            cryptoPrices[asset.id]?.[displayCurrency];
                          return (
                            <tr key={symbol}>
                              <td className="py-3">
                                <span className="font-semibold">
                                  {asset.name}
                                </span>
                                <span className="ml-2 text-zinc-500">
                                  {symbol}
                                </span>
                              </td>
                              <td className="py-3 text-right font-mono">
                                {quote
                                  ? formatCurrency(quote.price, displayCurrency)
                                  : priceLoading
                                    ? tx("Loading…")
                                    : tx("Unavailable")}
                              </td>
                              <td
                                className={`py-3 text-right font-mono ${
                                  quote?.change === null ||
                                  quote?.change === undefined
                                    ? "text-zinc-500"
                                    : quote.change >= 0
                                      ? "text-emerald-400"
                                      : "text-rose-400"
                                }`}
                              >
                                {quote?.change === null ||
                                quote?.change === undefined
                                  ? tx("Unavailable")
                                  : `${quote.change >= 0 ? "+" : ""}${formatNumber(
                                      Math.abs(quote.change),
                                      appLocale,
                                      {
                                        minimumFractionDigits: 2,
                                        maximumFractionDigits: 2,
                                      },
                                    )}%`}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                </div>
              )}

              {activeTab === "market-alerts" && (
                <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                <h2 className="font-semibold">{tx("Create a price alert")}</h2>
                <form
                  onSubmit={handlePriceAlertSubmit}
                  className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_1.5fr_1fr_auto] sm:items-end"
                >
                  <div>
                    <label
                      htmlFor="alert-asset"
                      className="text-xs text-zinc-400"
                    >
                      {tx("Asset")}
                    </label>
                    <select
                      id="alert-asset"
                      value={alertAssetSymbol}
                      onChange={(event) =>
                        setAlertAssetSymbol(event.target.value)
                      }
                      disabled={
                        !user?.id ||
                        watchlistOwnerId !== user.id ||
                        watchlistLoading ||
                        watchlistSaving ||
                        Boolean(watchlistError)
                      }
                      className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-white"
                    >
                      {WATCHLIST_ASSETS
                        .filter(
                          (asset) =>
                            asset.symbol !== "PRY" ||
                            displayCurrency === "USD",
                        )
                        .map((asset) => (
                        <option key={asset.id} value={asset.symbol}>
                          {asset.symbol}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="alert-condition"
                      className="text-xs text-zinc-400"
                    >
                      {tx("Condition")}
                    </label>
                    <select
                      id="alert-condition"
                      value={alertCondition}
                      onChange={(event) =>
                        setAlertCondition(event.target.value)
                      }
                      disabled={
                        !user?.id ||
                        watchlistOwnerId !== user.id ||
                        watchlistLoading ||
                        watchlistSaving ||
                        Boolean(watchlistError)
                      }
                      className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-white"
                    >
                      <option value="above">
                        {tx("Price reaches or exceeds")}
                      </option>
                      <option value="below">
                        {tx("Price falls to or below")}
                      </option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="alert-threshold"
                      className="text-xs text-zinc-400"
                    >
                      {tx("Threshold (")}
                      {displayCurrency})
                    </label>
                    <input
                      id="alert-threshold"
                      type="number"
                      min="0"
                      step="any"
                      required
                      value={alertThreshold}
                      onChange={(event) =>
                        setAlertThreshold(event.target.value)
                      }
                      disabled={
                        !user?.id ||
                        watchlistOwnerId !== user.id ||
                        watchlistLoading ||
                        watchlistSaving ||
                        Boolean(watchlistError)
                      }
                      placeholder={tx("Enter target price")}
                      className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs font-mono text-white"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-zinc-300">
                    <input
                      type="checkbox"
                      checked={alertSendPush}
                      onChange={(event) =>
                        setAlertSendPush(event.target.checked)
                      }
                      disabled={
                        pushSubscriptionCount === 0 ||
                        pushSubscriptionLoading ||
                        pushSubscriptionSaving
                      }
                      className="accent-blue-500"
                    />
                    {tx("Send background push")}
                  </label>
                  <button
                    type="submit"
                    disabled={
                      !user?.id ||
                      watchlistOwnerId !== user.id ||
                      watchlistLoading ||
                      watchlistSaving ||
                      Boolean(watchlistError)
                    }
                    className="rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {tx("Add alert")}
                  </button>
                </form>
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/40 p-3">
                  <div>
                    <p className="text-xs font-medium text-zinc-200">
                      {tx("Background push delivery")}
                    </p>
                    <p className="mt-1 text-[10px] text-zinc-500">
                      {pushSubscriptionCount > 0
                        ? `${pushSubscriptionCount} ${tx(pushSubscriptionCount === 1 ? "device is connected." : "devices are connected.")}`
                        : tx("No devices are connected.")}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={
                      pushThisDeviceEnabled
                        ? handleDisableMarketAlertPush
                        : handleEnableMarketAlertPush
                    }
                    disabled={
                      !user?.id ||
                      pushSubscriptionLoading ||
                      pushSubscriptionSaving
                    }
                    className="rounded-lg border border-zinc-700 px-3 py-2 text-[10px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                  >
                    {pushSubscriptionSaving
                      ? tx("Saving…")
                      : pushThisDeviceEnabled
                        ? tx("Disable on this device")
                        : tx("Enable on this device")}
                  </button>
                </div>
                {pushSubscriptionError && (
                  <p className="mt-3 text-xs text-amber-300" role="alert">
                    {tx(pushSubscriptionError)}
                  </p>
                )}
                {priceCurrencyCodes.length > 0 &&
                  !priceCurrencyCodes.includes(displayCurrency) && (
                    <p className="mt-3 text-xs text-amber-300" role="status">
                      {tx(
                        "Price alerts are unavailable in this currency. Choose a currency supported by the public price feed.",
                      )}
                    </p>
                  )}

                {watchlistLoading ||
                (watchlistError &&
                  !watchlistUsingBrowserFallback) ? null : priceAlerts.length ===
                  0 ? (
                  <p className="mt-5 text-xs text-zinc-500">
                    {tx("No price alerts yet.")}
                  </p>
                ) : (
                  <ul className="mt-5 divide-y divide-zinc-800">
                    {priceAlerts.map((alert) => (
                      <li
                        key={alert.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                      >
                        <div>
                          <p className="font-medium">
                            {alert.symbol}{" "}
                            {alert.condition === "above" ? "≥" : "≤"}{" "}
                            {formatCurrency(alert.threshold, alert.currency)}
                          </p>
                          <p
                            className={`mt-1 ${
                              alert.triggeredAt
                                ? "text-emerald-400"
                                : "text-zinc-500"
                            }`}
                          >
                            {alert.triggeredAt
                              ? `${tx("Triggered at")} ${formatCurrency(alert.triggeredPrice, alert.currency)} · ${formatDateTime(alert.triggeredAt)}`
                              : tx(
                                  "Waiting for a matching public price update",
                                )}
                          </p>
                          <label className="mt-2 flex items-center gap-2 text-[10px] text-zinc-500">
                            <input
                              type="checkbox"
                              checked={alert.pushEnabled === true}
                              onChange={(event) =>
                                togglePriceAlertPush(
                                  alert.id,
                                  event.target.checked,
                                )
                              }
                              disabled={
                                watchlistSaving ||
                                Boolean(watchlistError) ||
                                (pushSubscriptionCount === 0 &&
                                  alert.pushEnabled !== true)
                              }
                              className="accent-blue-500"
                            />
                            {tx("Send a push notification when triggered")}
                          </label>
                          {alert.pushEnabled && pushSubscriptionCount === 0 && (
                            <p className="mt-1 text-[10px] text-amber-300">
                              {tx("Connect a device to receive push delivery.")}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => removePriceAlert(alert.id)}
                          disabled={
                            !user?.id ||
                            watchlistOwnerId !== user.id ||
                            watchlistLoading ||
                            watchlistSaving ||
                            Boolean(watchlistError)
                          }
                          className="rounded-lg border border-zinc-700 px-3 py-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                        >
                          {tx("Remove")}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-4 text-[10px] leading-5 text-zinc-500">
                  {watchlistUsingBrowserFallback
                    ? tx(
                        "Account sync is unavailable; browser-saved preferences have not been changed. Background delivery requires account storage and a configured scheduler.",
                      )
                    : tx(
                        "Alert thresholds are evaluated by the scheduled server worker, so push alerts can arrive while the app is closed. Push delivery also requires a connected device and configured VAPID keys and scheduler.",
                      )}
                </p>
                {watchlistSaving && (
                  <p className="mt-3 text-xs text-zinc-400" role="status">
                    {tx("Saving your watchlist…")}
                  </p>
                )}
                {priceError && (
                  <p className="mt-3 text-xs text-amber-300" role="status">
                    {tx(
                      "Price alerts cannot be checked until price data is available.",
                    )}{" "}
                    {tx(priceError)}{" "}
                    <button
                      type="button"
                      onClick={() => setPriceRefreshKey((key) => key + 1)}
                      className="underline"
                    >
                      {tx("Retry")}
                    </button>
                  </p>
                )}
              </div>
              )}
            </section>
          )}

          {activeTab === "settings" && (
            <section className="mx-auto max-w-3xl space-y-6">
              <div>
                <h1 className="text-xl font-bold">{tx("Account Settings")}</h1>
                <p className="mt-1 text-xs text-zinc-400">
                  {tx("Manage your profile and regional display preferences")}
                </p>
              </div>
              {accountProfileLoading ? (
                <div className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5 text-xs text-zinc-400">
                  {tx("Loading account preferences…")}
                </div>
              ) : accountProfile ? (
                <form
                  onSubmit={handleAccountPreferencesSave}
                  className="space-y-5 rounded-2xl border border-zinc-800 bg-[#12141a] p-5"
                >
                  {accountProfileError && (
                    <p className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-200" role="alert">
                      {tx(accountProfileError)}
                    </p>
                  )}
                  {accountProfileMessage && (
                    <p className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-emerald-200" role="status">
                      {tx(accountProfileMessage)}
                    </p>
                  )}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {[
                      ["First name", accountProfile.first_name],
                      ["Last name", accountProfile.last_name],
                      ["Username", accountProfile.username ? `@${accountProfile.username}` : ""],
                      ["Date of birth", accountProfile.date_of_birth],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">{tx(label)}</p>
                        <p className="mt-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-zinc-300">{value || tx("Not set")}</p>
                      </div>
                    ))}
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="space-y-1 text-xs text-zinc-400">
                      <span>{tx("Country")}</span>
                      <select
                        value={accountProfile.country_code || ""}
                        onChange={(event) =>
                          setAccountProfile((current) => ({
                            ...(current || {}),
                            country_code: normalizeCountryCode(event.target.value),
                          }))
                        }
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-white"
                      >
                        <option value="">{tx("Select country")}</option>
                        {COUNTRY_OPTIONS.map(({ code, name }) => (
                          <option key={code} value={code}>{tx(name)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-xs text-zinc-400">
                      <span>{tx("Language")}</span>
                      <select
                        value={accountProfile.preferred_language || "English"}
                        onChange={(event) =>
                          setAccountProfile((current) => ({
                            ...(current || {}),
                            preferred_language: event.target.value,
                          }))
                        }
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-white"
                      >
                        {LANDING_LANGUAGES.map((language) => (
                          <option key={language.value} value={language.value}>{tx(language.label)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-xs text-zinc-400 sm:col-span-2">
                      <span>{tx("Display currency")}</span>
                      <select
                        value={accountProfile.currency_code || "USD"}
                        onChange={(event) =>
                          setAccountProfile((current) => ({
                            ...(current || {}),
                            currency_code: event.target.value,
                          }))
                        }
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-white"
                      >
                        {DISPLAY_CURRENCY_OPTIONS.map((currency) => (
                          <option key={currency.code} value={currency.code}>{currency.code} — {currency.name}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={accountProfileSaving}
                    className="rounded-lg bg-blue-600 px-4 py-2.5 text-xs font-medium text-white disabled:opacity-50"
                  >
                    {accountProfileSaving ? tx("Saving…") : tx("Save preferences")}
                  </button>
                </form>
              ) : (
                <p className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5 text-xs text-rose-300" role="alert">
                  {tx(accountProfileError || "Account preferences could not be loaded.")}
                </p>
              )}
            </section>
          )}

          {activeTab === "support" && (
            <section className="mx-auto max-w-4xl space-y-6">
              <div>
                <h1 className="text-xl font-bold">{tx("Help & Support")}</h1>
                <p className="mt-1 text-xs text-zinc-400">
                  {tx("Account and feature information")}
                </p>
              </div>
              <div className="space-y-4">
                <article className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                  <h2 className="font-semibold">
                    {tx("Balances and portfolio values")}
                  </h2>
                  <p className="mt-2 text-sm leading-6 text-zinc-400">
                    {tx("Wallet quantities and public market prices.")}
                  </p>
                </article>
                <article className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                  <h2 className="font-semibold">{tx("Transfers")}</h2>
                  <p className="mt-2 text-sm leading-6 text-zinc-400">
                    {tx(
                      "Account-to-account transfers require a registered recipient and sufficient asset balance. If a request outcome is uncertain, retry the same recipient, asset, and amount so the original request can be checked safely.",
                    )}
                  </p>
                </article>
                <article className="rounded-2xl border border-zinc-800 bg-[#12141a] p-5">
                  <h2 className="font-semibold">{tx("Withdrawals")}</h2>
                  <p className="mt-2 text-sm leading-6 text-zinc-400">
                    {tx(
                      "Withdrawal requests are reviewed by an administrator. The requested amount is reserved until an administrator approves or declines the request.",
                    )}
                  </p>
                </article>
              </div>
              <form
                onSubmit={handleSupportRequestSubmit}
                className="space-y-5 rounded-2xl border border-zinc-800 bg-[#12141a] p-5 sm:p-6"
              >
                <div>
                  <h2 className="font-semibold">
                    {tx("Submit a support request")}
                  </h2>
                  <p className="mt-1 text-xs leading-5 text-zinc-400">
                    {tx(
                      "Send us a message and our support team will follow up.",
                    )}
                  </p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="support-subject"
                      className="mb-1.5 block text-xs font-medium text-zinc-300"
                    >
                      {tx("Subject")}
                    </label>
                    <input
                      id="support-subject"
                      type="text"
                      value={supportSubject}
                      onChange={(event) =>
                        setSupportSubject(event.target.value)
                      }
                      maxLength={160}
                      required
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-sm text-white outline-none transition focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="support-category"
                      className="mb-1.5 block text-xs font-medium text-zinc-300"
                    >
                      {tx("Category")}
                    </label>
                    <select
                      id="support-category"
                      value={supportCategory}
                      onChange={(event) =>
                        setSupportCategory(event.target.value)
                      }
                      required
                      className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-sm text-white outline-none transition focus:border-blue-500"
                    >
                      {SUPPORT_CATEGORIES.map((category) => (
                        <option key={category} value={category}>
                          {tx(category[0].toUpperCase() + category.slice(1))}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="support-message"
                    className="mb-1.5 block text-xs font-medium text-zinc-300"
                  >
                    {tx("Message")}
                  </label>
                  <textarea
                    id="support-message"
                    value={supportMessage}
                    onChange={(event) => setSupportMessage(event.target.value)}
                    placeholder={tx("Describe how we can help…")}
                    maxLength={5000}
                    rows={6}
                    required
                    className="w-full resize-y rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-sm text-white outline-none transition placeholder:text-zinc-500 focus:border-blue-500"
                  />
                </div>
                {supportError && (
                  <p
                    className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-200"
                    role="alert"
                  >
                    {tx(supportError)}
                  </p>
                )}
                {supportSuccess && (
                  <p
                    className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs text-emerald-200"
                    role="status"
                  >
                    {tx(supportSuccess)}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={supportSubmitting}
                  className="inline-flex min-h-11 items-center justify-center rounded-xl bg-blue-600 px-5 py-3 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {supportSubmitting ? tx("Submitting…") : tx("Submit request")}
                </button>
              </form>

              <section className="space-y-4 rounded-2xl border border-zinc-800 bg-[#12141a] p-5 sm:p-6">
                <div>
                  <h2 className="font-semibold">{tx("Your requests")}</h2>
                </div>
                {supportRequestsError ? (
                  <div
                    className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-xs text-rose-200"
                    role="alert"
                  >
                    <p>{tx(supportRequestsError)}</p>
                    <button
                      type="button"
                      onClick={() =>
                        setSupportRequestsRetryKey((key) => key + 1)
                      }
                      className="mt-2 underline"
                    >
                      {tx("Retry")}
                    </button>
                  </div>
                ) : supportRequestsLoading ? (
                  <p
                    className="py-6 text-center text-xs text-zinc-400"
                    role="status"
                  >
                    {tx("Loading support requests…")}
                  </p>
                ) : supportRequests.length === 0 ? (
                  <p className="py-6 text-center text-xs text-zinc-400">
                    {tx("No support requests yet.")}
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {supportRequests.map((request) => (
                      <li
                        key={request.id}
                        className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4"
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0">
                            <h3 className="break-words text-sm font-medium text-zinc-100">
                              {request.subject}
                            </h3>
                            <p className="mt-1 text-[11px] capitalize text-zinc-400">
                              {tx(
                                request.category[0].toUpperCase() +
                                  request.category.slice(1),
                              )}{" "}
                              ·{" "}
                              {tx(
                                request.status
                                  .replaceAll("_", " ")
                                  .replace(/^\w/, (letter) =>
                                    letter.toUpperCase(),
                                  ),
                              )}
                            </p>
                          </div>
                          <time
                            dateTime={request.created_at}
                            className="shrink-0 text-[11px] text-zinc-500"
                          >
                            {Number.isNaN(Date.parse(request.created_at))
                              ? tx("Date unavailable")
                              : formatDateTime(request.created_at)}
                          </time>
                        </div>
                        <p className="mt-3 whitespace-pre-wrap break-words text-xs leading-5 text-zinc-300">
                          {request.message}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </section>
          )}

          {activeTab === "wallet" && (
            <div className="space-y-6 max-w-5xl mx-auto">
              <div className="bg-[#12141a] border border-zinc-800/80 rounded-2xl p-6 shadow-xl space-y-6">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <div>
                    <h1 className="text-xl font-bold">{tx("Wallet Hub")}</h1>
                  </div>

                  {user?.id && (
                    <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-[10px] uppercase tracking-wider text-zinc-500">
                          {tx("Wallet account ID")}
                        </p>
                        <code
                          className="block max-w-52 truncate text-xs text-zinc-200"
                          title={user.id}
                        >
                          {`${user.id.slice(0, 8)}…${user.id.slice(-8)}`}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyWalletId}
                        aria-label={
                          walletIdCopied
                            ? "Account ID copied"
                            : "Copy account ID"
                        }
                        title={
                          walletIdCopied ? "Copied" : "Copy full account ID"
                        }
                        className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                      >
                        {walletIdCopied ? (
                          <Check className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </button>
                      {walletIdCopied && (
                        <span
                          role="status"
                          className="text-[10px] text-emerald-300"
                        >
                          {tx("Copied")}
                        </span>
                      )}
                      {walletIdCopyMessage && (
                        <span
                          role="status"
                          className="text-[10px] text-amber-300"
                        >
                          {tx(walletIdCopyMessage)}
                        </span>
                      )}
                    </div>
                  )}

                  <div
                    role="group"
                    aria-label={tx("Wallet actions")}
                    className="flex bg-zinc-900 border border-zinc-800 p-1 rounded-xl"
                  >
                    {[
                      "deposit",
                      "withdraw",
                      "transfer",
                      ...(isAdmin ? ["admin-send"] : []),
                      ...(isAdmin ? ["admin-credit"] : []),
                    ].map((st) => (
                      <button
                        key={st}
                        type="button"
                        aria-pressed={walletSubTab === st}
                        onClick={() => setWalletSubTab(st)}

                        className={`px-4 py-2 rounded-lg text-xs font-semibold capitalize transition ${
                          walletSubTab === st
                            ? "bg-blue-600 text-white shadow"
                            : "text-zinc-400 hover:text-white"
                        }`}
                      >
                        {st === "admin-credit"
                          ? tx("Admin credit")
                          : st === "admin-send"
                            ? tx("Admin send")
                            : st}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-sm font-semibold">
                      {tx("Your balances")}
                    </h2>
                    <button
                      type="button"
                      onClick={() => fetchWalletBalances()}
                      disabled={walletLoading}
                      className="text-xs text-blue-400 hover:text-blue-300 disabled:opacity-50"
                    >
                      {walletLoading
                        ? tx("Refreshing…")
                        : tx("Refresh balances")}
                    </button>
                  </div>
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-zinc-500">
                        {tx("Total priced value")}
                      </p>
                      <p className="mt-1 text-lg font-bold text-zinc-100">
                        {!walletLoading &&
                        !walletError &&
                        walletBalances.length > 0
                          ? formatCurrency(totalWalletValue, displayCurrency)
                          : "—"}
                      </p>
                      {unpricedWalletCount > 0 && (
                        <p className="mt-1 text-[10px] text-amber-300">
                          {tx("Excludes")} {unpricedWalletCount}{" "}
                          {tx(unpricedWalletCount === 1 ? "asset" : "assets")}{" "}
                          {tx("without a price.")}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="display-currency"
                        className="text-[10px] text-zinc-400"
                      >
                        {tx("Display currency")}
                      </label>
                      <select
                        id="display-currency"
                        value={displayCurrency}
                        onChange={handleDisplayCurrencyChange}
                        className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
                      >
                        {DISPLAY_CURRENCY_OPTIONS.map((currency) => (
                          <option key={currency.code} value={currency.code}>
                            {currency.code} — {currency.name}
                            {!priceCurrencyCodes.includes(currency.code)
                              ? ` (${tx("prices unavailable")})`
                              : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {priceError && (
                    <p className="text-xs text-amber-300" role="status">
                      {pricesUpdatedAt
                        ? `${tx("Price refresh failed. Values use the last successful update from")} ${formatDateTime(pricesUpdatedAt)}.`
                        : tx(
                            "Prices are unavailable; fiat values are not being estimated.",
                          )}{" "}
                      <button
                        type="button"
                        onClick={() => setPriceRefreshKey((key) => key + 1)}
                        className="underline"
                      >
                        {tx("Retry")}
                      </button>
                    </p>
                  )}
                  <p className="text-[10px] text-zinc-500">
                    {tx("Public crypto prices refreshed about every minute.")}{" "}
                    <a
                      href="https://www.coingecko.com/"
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-400 hover:underline"
                    >
                      {tx("Price data by CoinGecko")}
                    </a>
                    {pricesUpdatedAt
                      ? ` · ${tx("Last updated")} ${formatDateTime(pricesUpdatedAt)}`
                      : ""}
                    {priceLoading && !pricesUpdatedAt
                      ? tx(" · Loading prices…")
                      : ""}
                  </p>
                  {walletError && (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/20 bg-rose-500/5 p-3 text-xs text-rose-300"
                    >
                      <span>{tx(walletError)}</span>
                      <button
                        type="button"
                        onClick={() => fetchWalletBalances()}
                        disabled={walletLoading}
                        className="underline disabled:opacity-50"
                      >
                        {tx("Retry")}
                      </button>
                    </div>
                  )}
                  {walletLoading ? (
                    <p className="text-xs text-zinc-400">
                      {tx("Loading your balances…")}
                    </p>
                  ) : walletError ? null : walletBalances.length === 0 ? (
                    <p className="text-xs text-zinc-400 bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
                      {tx(
                        "No wallet balance records are available for this account.",
                      )}
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {walletBalances.map((wallet) => (
                        <div
                          key={wallet.asset}
                          className="bg-[#161821] border border-zinc-800 p-4 rounded-xl"
                        >
                          <p className="text-[10px] text-zinc-400 uppercase tracking-wider">
                            {wallet.asset}
                          </p>
                          <p className="text-lg font-bold text-emerald-400 mt-1 break-all">
                            {formatFinancialAmount(wallet.balance)}
                          </p>
                          <p className="mt-2 text-xs font-medium text-zinc-300">
                            {Number.isFinite(
                              getCryptoPrice(
                                cryptoPrices,
                                wallet.asset,
                                currencyKey,
                              ),
                            )
                              ? formatCurrency(
                                  Number(wallet.balance) *
                                    getCryptoPrice(
                                      cryptoPrices,
                                      wallet.asset,
                                      currencyKey,
                                    ),
                                  displayCurrency,
                                )
                              : tx("Price unavailable")}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {walletSubTab === "deposit" && (
                  <div className="mx-auto max-w-xl space-y-6">
                    <h2 className="text-lg font-semibold">{tx("Deposit")}</h2>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {[
                        "Asset & network",
                        "Amount",
                        "Reference",
                        "Review",
                      ].map((label, index) => (
                        <div
                          key={label}
                          aria-current={
                            depositStep === index + 1 ? "step" : undefined
                          }
                          className={`rounded-lg p-3 text-center text-xs ${
                            depositStep === index + 1
                              ? "border border-blue-500 bg-blue-600/20 text-blue-300"
                              : depositStep > index + 1
                                ? "bg-blue-500/10 text-blue-400"
                                : "bg-[#161821] text-zinc-500"
                          }`}
                        >
                          {tx(label)}
                        </div>
                      ))}
                    </div>
                    <form
                      onSubmit={handleDepositSubmit}
                      className="space-y-5 rounded-xl border border-zinc-800 bg-[#12141a] p-5"
                    >
                      {depositStep === 1 && (
                        <div className="space-y-4">
                          <label
                            htmlFor="deposit-asset"
                            className="block text-sm font-medium"
                          >
                            {tx("Choose an asset")}
                          </label>
                          <select
                            id="deposit-asset"
                            value={depositAsset}
                            onChange={(event) => {
                              const nextAsset = event.target.value;
                              setDepositAsset(nextAsset);
                              setDepositNetwork(
                                WITHDRAWAL_NETWORKS[nextAsset]?.[0] || "",
                              );
                              setDepositAmount("");
                              setDepositDisplayAmount("");
                              setDepositAmountDenomination("asset");
                              setDepositReferenceAddress("");
                              setDepositValidationError("");
                            }}
                            disabled={depositSubmitting}
                            className="w-full rounded-lg border border-zinc-700 bg-[#161821] p-3 text-sm text-white focus:border-blue-500 focus:outline-none"
                          >
                            {depositAssetOptions.map((asset) => (
                              <option key={asset} value={asset}>
                                {asset}
                              </option>
                            ))}
                          </select>
                          <label
                            htmlFor="deposit-network"
                            className="block text-sm font-medium"
                          >
                            {tx("Network")}
                          </label>
                          <select
                            id="deposit-network"
                            value={depositNetwork}
                            onChange={(event) => {
                              setDepositNetwork(event.target.value);
                              setDepositReferenceAddress("");
                              setDepositValidationError("");
                            }}
                            disabled={depositSubmitting}
                            className="w-full rounded-lg border border-zinc-700 bg-[#161821] p-3 text-sm text-white focus:border-blue-500 focus:outline-none"
                          >
                            {depositNetworkOptions.map((network) => (
                              <option key={network} value={network}>
                                {network}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      {depositStep === 2 && (
                        <div className="space-y-3">
                          <h3 className="font-medium">
                            {tx("Enter deposit amount")}
                          </h3>
                          <p className="text-sm text-zinc-400">
                            {tx("Selected asset:")} {depositAsset} ·{" "}
                            {depositNetwork}
                          </p>
                          <p className="text-sm text-zinc-400" role="status">
                            {depositFeeLoading
                              ? tx("Loading deposit fee…")
                              : depositFeePercent === null
                                ? tx("Deposit fee is not configured. Deposits are unavailable.")
                                : `${tx("CoinMaster processing fee")}: ${formatNumber(depositFeePercent, appLocale, { maximumFractionDigits: 4 })}%`}
                          </p>
                          <AssetAmountEntry
                            id="deposit-amount"
                            label="Amount"
                            asset={depositAsset}
                            assetPrecision={depositAssetPrecision || 8}
                            displayCurrency={displayCurrency}
                            assetPrice={getCryptoPrice(
                              cryptoPrices,
                              depositAsset,
                              currencyKey,
                            )}
                            amount={depositAmount}
                            onAmountChange={(value) => {
                              setDepositAmount(value);
                              setDepositValidationError("");
                            }}
                            onDisplayAmountChange={setDepositDisplayAmount}
                            onDenominationChange={setDepositAmountDenomination}
                            translate={tx}
                            className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-[#161821] p-3 text-white outline-none focus:border-blue-500"
                          />
                        </div>
                      )}
                      {depositStep === 3 && (
                        <div className="space-y-3">
                          <h3 className="font-medium">
                            {tx("Deposit address")}
                          </h3>
                          <p className="text-sm text-zinc-400">
                            {depositAsset} · {depositNetwork}
                          </p>
                          <div className="flex flex-col items-start gap-3 rounded-lg border border-zinc-800 bg-[#161821] p-4 sm:flex-row sm:items-center sm:justify-between">
                            <p className="min-w-0 break-all font-mono text-sm text-zinc-200">
                              {depositReferenceAddress}
                            </p>
                            <AddressCopyButton
                              address={depositReferenceAddress}
                              translate={tx}
                            />
                          </div>
                        </div>
                      )}
                      {depositStep === 4 && depositFeeDetails && (
                        <div className="space-y-4">
                          <h3 className="font-medium">
                            {tx("Review deposit")}
                          </h3>
                          <dl className="space-y-3 rounded-lg bg-[#161821] p-4 text-sm">
                            <div className="flex justify-between gap-4">
                              <dt className="text-zinc-400">{tx("Asset")}</dt>
                              <dd>{depositAsset}</dd>
                            </div>
                            <div className="flex justify-between gap-4">
                              <dt className="text-zinc-400">{tx("Network")}</dt>
                              <dd className="text-right">{depositNetwork}</dd>
                            </div>
                            <div className="space-y-2 border-t border-zinc-700 pt-3">
                              <dt className="text-zinc-400">
                                {tx("Deposit address")}
                              </dt>
                              <dd className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <span className="min-w-0 break-all font-mono text-zinc-200">
                                  {depositReferenceAddress}
                                </span>
                                <AddressCopyButton
                                  address={depositReferenceAddress}
                                  translate={tx}
                                />
                              </dd>
                            </div>
                            <div className="flex justify-between gap-4">
                              <dt className="text-zinc-400">
                                {tx("Deposit amount")}
                              </dt>
                              <dd>
                                {depositAmountDenomination === "display"
                                  ? formatCurrency(
                                      displayDepositFeeDetails?.grossAmount,
                                      displayCurrency,
                                    )
                                  : `${formatAssetAmount(depositFeeDetails.grossAmount)} ${depositAsset}`}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-4">
                              <dt className="text-zinc-400">
                                {tx("CoinMaster processing fee")} (
                                {formatNumber(depositFeePercent, appLocale, {
                                  maximumFractionDigits: 4,
                                })}
                                %)
                              </dt>
                              <dd>
                                {depositAmountDenomination === "display"
                                  ? formatCurrency(
                                      displayDepositFeeDetails?.feeAmount,
                                      displayCurrency,
                                    )
                                  : `${formatAssetAmount(depositFeeDetails.feeAmount)} ${depositAsset}`}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-4 border-t border-zinc-700 pt-3 font-semibold">
                              <dt className="text-zinc-300">
                                {tx("Net deposit amount")}
                              </dt>
                              <dd>
                                {depositAmountDenomination === "display"
                                  ? formatCurrency(
                                      displayDepositFeeDetails?.netAmount,
                                      displayCurrency,
                                    )
                                  : `${formatAssetAmount(depositFeeDetails.netAmount)} ${depositAsset}`}
                              </dd>
                            </div>
                          </dl>
                        </div>
                      )}
                      {depositValidationError && (
                        <p className="text-sm text-rose-300" role="alert">
                          {tx(depositValidationError)}
                        </p>
                      )}
                      <div className="flex gap-3">
                        {depositStep > 1 && (
                          <button
                            type="button"
                            disabled={depositSubmitting}
                            onClick={() => {
                              setDepositStep((step) => step - 1);
                              setDepositValidationError("");
                            }}
                            className="flex-1 rounded-lg border border-zinc-700 p-3 disabled:opacity-50"
                          >
                            {tx("Back")}
                          </button>
                        )}
                        <button
                          type="submit"
                          disabled={depositSubmitting}
                          className="flex-1 rounded-lg bg-blue-600 p-3 font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {depositSubmitting
                            ? tx("Processing…")
                            : depositStep === 4
                              ? tx("Submit deposit request")
                              : tx("Continue")}
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                {walletSubTab === "withdraw" && (
                  <div className="space-y-6">
                    <div className="grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-5">
                      {[
                        "1. Asset",
                        "2. Amount",
                        "3. Address",
                        "4. Network",
                        "5. Review",
                      ].map((label, idx) => (
                        <div
                          key={label}
                          className={`py-2 border-b-2 font-medium ${
                            withdrawStep === idx + 1
                              ? "border-blue-500 text-blue-400"
                              : "border-zinc-800 text-zinc-500"
                          }`}
                        >
                          {label}
                        </div>
                      ))}
                    </div>

                    <form
                      onSubmit={handleWithdrawSubmit}
                      className="space-y-4 max-w-md mx-auto"
                    >
                      {withdrawStep === 1 && (
                        <div>
                          <label
                            htmlFor="withdraw-method"
                            className="text-xs text-zinc-400"
                          >
                            {tx("Asset")}
                          </label>
                          <select
                            id="withdraw-method"
                            value={withdrawMethod}
                            onChange={(event) => {
                              if (event.target.value !== withdrawMethod) {
                                setWithdrawAddress("");
                                setWithdrawAmount("");
                                setWithdrawNetwork(
                                  WITHDRAWAL_NETWORKS[
                                    event.target.value
                                  ]?.[0] || "",
                                );
                              }
                              setWithdrawMethod(event.target.value);
                              setWithdrawStopped(false);
                              setWithdrawValidationError("");
                            }}
                            className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500"
                          >
                            <option value="">{tx("Select an asset")}</option>
                            {Object.keys(WITHDRAWAL_NETWORKS).map((asset) => (
                              <option key={asset} value={asset}>
                                {asset}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {withdrawStep === 2 && (
                        <div>
                          <AssetAmountEntry
                            id="withdraw-amount"
                            label="Amount"
                            asset={withdrawMethod}
                            displayCurrency={displayCurrency}
                            assetPrice={getCryptoPrice(
                              cryptoPrices,
                              withdrawMethod,
                              currencyKey,
                            )}
                            amount={withdrawAmount}
                            onAmountChange={(value) => {
                              setWithdrawAmount(value);
                              setWithdrawValidationError("");
                            }}
                            translate={tx}
                            className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs font-mono text-white"
                          />
                        </div>
                      )}

                      {withdrawStep === 3 && (
                        <div>
                          <label
                            htmlFor="withdraw-address"
                            className="text-xs text-zinc-400"
                          >
                            {tx("Destination address")}
                          </label>
                          <input
                            id="withdraw-address"
                            type="text"
                            autoComplete="off"
                            minLength={8}
                            required
                            placeholder={`Enter ${withdrawMethod} destination address`}
                            value={withdrawAddress}
                            onChange={(event) => {
                              setWithdrawAddress(event.target.value);
                              setWithdrawValidationError("");
                            }}
                            className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2.5 text-xs font-mono text-white focus:outline-none focus:border-blue-500"
                          />
                        </div>
                      )}

                      {withdrawStep === 4 && (
                        <div>
                          <label
                            htmlFor="withdraw-network"
                            className="text-xs text-zinc-400"
                          >
                            {tx("Network")}
                          </label>
                          <select
                            id="withdraw-network"
                            required
                            value={withdrawNetwork}
                            onChange={(event) => {
                              setWithdrawNetwork(event.target.value);
                              setWithdrawValidationError("");
                            }}
                            className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500"
                          >
                            <option value="">{tx("Select a network")}</option>
                            {withdrawalNetworkOptions.map((network) => (
                              <option key={network} value={network}>
                                {network}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {withdrawStep === 5 && (
                        <div className="space-y-4">
                          <h2 className="text-sm font-semibold">
                            {tx("Review withdrawal details")}
                          </h2>
                          <dl className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 bg-zinc-900/60 px-4">
                            <div className="flex justify-between gap-4 py-3 text-xs">
                              <dt className="text-zinc-400">{tx("Asset")}</dt>
                              <dd className="font-medium text-zinc-100">
                                {withdrawMethod}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-4 py-3 text-xs">
                              <dt className="text-zinc-400">{tx("Network")}</dt>
                              <dd className="text-right font-medium text-zinc-100">
                                {withdrawNetwork}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-4 py-3 text-xs">
                              <dt className="text-zinc-400">
                                {tx("Withdrawal amount")}
                              </dt>
                              <dd className="font-medium text-zinc-100">
                                {formatAssetAmount(
                                  withdrawalFeeDetails?.grossAmount,
                                )}{" "}
                                {withdrawMethod}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-4 py-3 text-xs">
                              <dt className="text-zinc-400">
                                {tx("CoinMaster withdrawal fee (0%)")}
                              </dt>
                              <dd className="font-medium text-zinc-100">
                                {formatAssetAmount(
                                  withdrawalFeeDetails?.feeAmount,
                                )}{" "}
                                {withdrawMethod}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-4 py-3 text-xs">
                              <dt className="text-zinc-400">
                                {tx("Net withdrawal amount")}
                              </dt>
                              <dd className="font-medium text-zinc-100">
                                {formatAssetAmount(
                                  withdrawalFeeDetails?.netAmount,
                                )}{" "}
                                {withdrawMethod}
                              </dd>
                            </div>
                            <div className="flex justify-between gap-4 py-3 text-xs">
                              <dt className="text-zinc-400">
                                {tx("Destination address")}
                              </dt>
                              <dd className="max-w-[65%] break-all text-right font-mono text-zinc-100">
                                {withdrawAddress}
                              </dd>
                            </div>
                          </dl>
                        </div>
                      )}

                      {withdrawValidationError && (
                        <p
                          id="withdraw-validation-error"
                          className="text-xs text-rose-300"
                          role="alert"
                        >
                          {tx(withdrawValidationError)}
                        </p>
                      )}

                      <div className="flex gap-3">
                        {withdrawStep > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setWithdrawValidationError("");
                              setWithdrawStep((step) => Math.max(1, step - 1));
                            }}
                            disabled={withdrawSubmitting || withdrawStopped}
                            className="flex-1 rounded-xl border border-zinc-700 py-3 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
                          >
                            {tx("Back")}
                          </button>
                        )}
                        <button
                          type="submit"
                          disabled={withdrawSubmitting || withdrawStopped}
                          className="flex-1 rounded-xl bg-blue-600 py-3 text-xs font-bold text-white transition hover:bg-blue-500"
                        >
                          {withdrawSubmitting
                            ? tx("Processing…")
                            : withdrawStep === 4
                              ? tx("Review withdrawal")
                              : withdrawStep === 5
                                ? tx("Complete review")
                                : tx("Continue")}
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                {(walletSubTab === "transfer" ||
                  (walletSubTab === "admin-send" && isAdmin)) && (
                  <div className="space-y-4 max-w-lg">
                    <div>
                      <h2 className="text-sm font-semibold">
                        {walletSubTab === "admin-send"
                          ? tx("Admin send")
                          : tx("Send assets")}
                      </h2>
                      <p className="text-xs text-zinc-400 mt-1">
                        {walletSubTab === "admin-send"
                          ? tx(
                              "Send assets to any registered account without checking or debiting the admin wallet. This is separate from Admin credit.",
                            )
                          : tx(
                              "Send assets to another registered CoinMaster account by email.",
                            )}
                      </p>
                    </div>
                    <form onSubmit={handleDemoTransfer} className="space-y-4">
                      <div>
                        <label
                          htmlFor="transfer-recipient"
                          className="text-xs text-zinc-400"
                        >
                          {tx("Recipient account email")}
                        </label>
                        <input
                          id="transfer-recipient"
                          type="email"
                          required
                          value={transferEmail}
                          onChange={(e) => setTransferEmail(e.target.value)}
                          placeholder={tx("recipient@example.com")}
                          className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="transfer-asset"
                          className="text-xs text-zinc-400"
                        >
                          {tx("Asset")}
                        </label>
                        <select
                          id="transfer-asset"
                          value={transferAsset}
                          onChange={(e) => setTransferAsset(e.target.value)}
                          className="mt-1 w-full bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-blue-500"
                        >
                          {(walletSubTab === "admin-send"
                            ? [
                                "BTC",
                                "ETH",
                                "USDT",
                                "USDC",
                                "LTC",
                                "BNB",
                                "SOL",
                              ]
                            : ["BTC", "ETH", "USDT", "USDC"]
                          ).map((asset) => (
                            <option key={asset} value={asset}>
                              {asset}
                            </option>
                          ))}
                        </select>
                      </div>
                      <AssetAmountEntry
                          id="transfer-amount"
                          label="Amount"
                          asset={transferAsset}
                          displayCurrency={displayCurrency}
                          assetPrice={getCryptoPrice(
                            cryptoPrices,
                            transferAsset,
                            currencyKey,
                          )}
                          amount={transferAmount}
                          onAmountChange={setTransferAmount}
                          translate={tx}
                          className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs font-mono text-white focus:border-blue-500 focus:outline-none"
                      />
                      {transferMessage && (
                        <p
                          role="status"
                          className={`text-xs ${transferMessage.includes("completed") ? "text-emerald-400" : "text-amber-400"}`}
                        >
                          {tx(transferMessage)}
                        </p>
                      )}
                      <button
                        type="submit"
                        disabled={transferLoading}
                        className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold py-3 rounded-xl transition text-xs"
                      >
                        {transferLoading
                          ? tx("Sending assets…")
                          : walletSubTab === "admin-send"
                            ? tx("Send as admin")
                            : tx("Send transfer")}
                      </button>
                    </form>
                  </div>
                )}

                {walletSubTab === "admin-credit" && isAdmin && (
                  <div className="max-w-lg space-y-4">
                    <div>
                      <h2 className="text-sm font-semibold">
                        {tx("Admin asset distribution")}
                      </h2>
                      <p className="mt-1 text-xs text-zinc-400">
                        {tx(
                          "Credit a registered account directly. This action does not debit your wallet and is recorded in the account ledger.",
                        )}
                      </p>
                    </div>
                    <div className="space-y-3">
                      <div>
                        <label
                          htmlFor="admin-credit-lookup-by"
                          className="text-xs text-zinc-400"
                        >
                          {tx("Find recipient by")}
                        </label>
                        <select
                          id="admin-credit-lookup-by"
                          value={adminCreditLookupBy}
                          onChange={(event) => {
                            setAdminCreditLookupBy(event.target.value);
                            setAdminCreditRecipient(null);
                            setAdminCreditConfirmed(false);
                            setAdminCreditMessage("");
                          }}
                          className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-white"
                        >
                          <option value="email">{tx("Email")}</option>
                          <option value="user_id">
                            {tx("Supabase User ID")}
                          </option>
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="admin-credit-identifier"
                          className="text-xs text-zinc-400"
                        >
                          {adminCreditLookupBy === "email"
                            ? tx("Recipient email")
                            : tx("Recipient Supabase User ID")}
                        </label>
                        <input
                          id="admin-credit-identifier"
                          type={
                            adminCreditLookupBy === "email" ? "email" : "text"
                          }
                          required
                          value={adminCreditIdentifier}
                          onChange={(event) => {
                            setAdminCreditIdentifier(event.target.value);
                            setAdminCreditRecipient(null);
                            setAdminCreditConfirmed(false);
                            setAdminCreditMessage("");
                          }}
                          placeholder={
                            adminCreditLookupBy === "email"
                              ? "recipient@example.com"
                              : "8f14e45f-ea3b-4d5e-9a73-5d0e1a93abcd"
                          }
                          className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleResolveAdminCreditRecipient}
                        disabled={adminCreditLoading}
                        className="w-full rounded-xl border border-zinc-700 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                      >
                        {adminCreditLoading
                          ? tx("Looking up recipient…")
                          : tx("Resolve recipient")}
                      </button>
                    </div>

                    {adminCreditRecipient && (
                      <form
                        onSubmit={handleAdminCredit}
                        className="space-y-3 rounded-xl border border-blue-500/30 bg-blue-500/5 p-4"
                      >
                        <div className="space-y-1 text-xs">
                          <p className="text-zinc-400">
                            {tx("Confirm recipient account")}
                          </p>
                          <p className="break-all font-semibold text-white">
                            {adminCreditRecipient.email}
                          </p>
                          <p className="break-all font-mono text-[10px] text-zinc-500">
                            {adminCreditRecipient.userId}
                          </p>
                        </div>
                        <label className="flex items-start gap-2 text-xs text-zinc-300">
                          <input
                            type="checkbox"
                            checked={adminCreditConfirmed}
                            onChange={(event) => {
                              setAdminCreditConfirmed(event.target.checked);
                              setAdminCreditMessage("");
                            }}
                            className="mt-0.5 accent-blue-500"
                          />
                          {tx("I confirm this is the intended recipient.")}
                        </label>
                        <div>
                          <label
                            htmlFor="admin-credit-asset"
                            className="text-xs text-zinc-400"
                          >
                            {tx("Asset")}
                          </label>
                          <select
                            id="admin-credit-asset"
                            value={adminCreditAsset}
                            onChange={(event) =>
                              setAdminCreditAsset(event.target.value)
                            }
                            className="mt-1 w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-white"
                          >
                            {[
                              "BTC",
                              "ETH",
                              "USDT",
                              "USDC",
                              "LTC",
                              "BNB",
                              "SOL",
                            ].map((asset) => (
                              <option key={asset} value={asset}>
                                {asset}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <AssetAmountEntry
                            id="admin-credit-amount"
                            label="Amount"
                            asset={adminCreditAsset}
                            displayCurrency={displayCurrency}
                            assetPrice={getCryptoPrice(
                              cryptoPrices,
                              adminCreditAsset,
                              currencyKey,
                            )}
                            amount={adminCreditAmount}
                            onAmountChange={setAdminCreditAmount}
                            translate={tx}
                            className="min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-xs text-white"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={adminCreditLoading || !adminCreditConfirmed}
                          className="w-full rounded-xl bg-blue-600 py-3 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-50"
                        >
                          {adminCreditLoading
                            ? tx("Crediting account…")
                            : tx("Credit recipient wallet")}
                        </button>
                      </form>
                    )}

                    {adminCreditMessage && (
                      <p
                        role="status"
                        className={`text-xs ${adminCreditMessage.startsWith("Credited ") ? "text-emerald-300" : "text-amber-300"}`}
                      >
                        {tx(adminCreditMessage)}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Withdrawal unavailable notice */}
      {withdrawErrorModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div
            ref={withdrawalDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="withdrawal-unavailable-title"
            className="bg-[#161821] border border-zinc-800 rounded-2xl p-6 max-w-md w-full text-center space-y-4 shadow-2xl"
          >
            <div className="w-12 h-12 bg-rose-500/10 border border-rose-500/20 text-rose-500 rounded-full flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <h3
                id="withdrawal-unavailable-title"
                className="font-bold text-base text-zinc-100"
              >
                {tx("Withdrawal unavailable")}
              </h3>
              <p className="text-xs text-zinc-400 mt-2" role="alert">
                {
                  "Action could not be completed due to an unforeseen error. Please contact Admin for assistance."
                }
              </p>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setWithdrawErrorModal(false)}
                className="w-full bg-zinc-900 border border-zinc-800 py-2.5 rounded-xl text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition"
              >
                {tx("Close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
