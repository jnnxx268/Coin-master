import { normalizeCountryCode } from "./locale-data.mjs";

const LANGUAGE_LOCALES = {
  English: 'en',
  French: 'fr',
  Spanish: 'es',
  Portuguese: 'pt',
  German: 'de',
};

export const PLAN_PRICES = Object.freeze({
  free: 0,
  starter: 12,
  pro: 29,
  advanced: 59,
});

export const PLAN_TRADING_CAPITAL = Object.freeze({
  free: 5,
  starter: 20,
  pro: 55,
  advanced: 180,
});

export const SUPPORTED_ASSET_NETWORKS = Object.freeze({
  BTC: Object.freeze(['Bitcoin']),
  ETH: Object.freeze(['Ethereum (ERC20)']),
  USDT: Object.freeze(['TRON (TRC20)']),
  USDC: Object.freeze(['Ethereum (ERC20)']),
  LTC: Object.freeze(['Litecoin']),
  BNB: Object.freeze(['BNB Smart Chain (BEP20)']),
  SOL: Object.freeze(['Solana']),
});

const DEPOSIT_PAIR_PRECISIONS = Object.freeze({
  'BTC|Bitcoin': 8,
  'ETH|Ethereum (ERC20)': 8,
  'USDT|TRON (TRC20)': 6,
  'USDC|Ethereum (ERC20)': 6,
  'LTC|Litecoin': 8,
  'BNB|BNB Smart Chain (BEP20)': 8,
  'SOL|Solana': 8,
});

export const getDepositAssetPrecision = (asset, network) =>
  SUPPORTED_ASSET_NETWORKS[asset]?.includes(network)
    ? DEPOSIT_PAIR_PRECISIONS[`${asset}|${network}`]
    : null;

export const getDeviceActivityLabel = ({
  model,
  mobile,
  platform,
} = {}) => {
  const normalizedModel =
    typeof model === 'string' ? model.trim().replace(/\s+/g, ' ') : '';
  if (
    normalizedModel &&
    !/[\u0000-\u001f\u007f]/.test(normalizedModel)
  ) {
    return normalizedModel.slice(0, 80);
  }
  if (platform === 'iPhone' || platform === 'iPad') return platform;
  if (mobile === true) return 'Mobile device';
  if (mobile === false) return 'Desktop device';
  return 'Unknown device';
};

export const getConfiguredDepositWallets = (destinations) => {
  if (!Array.isArray(destinations)) {
    throw new TypeError('Configured deposit wallets must be an array.');
  }

  const wallets = new Map();
  for (const destination of destinations) {
    if (!destination || typeof destination !== 'object') {
      throw new TypeError('A configured deposit wallet is invalid.');
    }

    const { asset, network, address } = destination;
    if (!SUPPORTED_ASSET_NETWORKS[asset]?.includes(network)) continue;
    if (
      typeof address !== 'string' ||
      !address.length ||
      address.trim() !== address ||
      address.endsWith('*****')
    ) {
      throw new Error('A configured deposit wallet address is invalid.');
    }

    const key = `${asset}|${network}`;
    const existing = wallets.get(key);
    if (existing && existing.address !== address) {
      throw new Error('Multiple deposit wallets are configured for one network.');
    }
    if (!existing) wallets.set(key, { asset, network, address });
  }

  return [...wallets.values()];
};

export const copyAddressToClipboard = async (
  address,
  clipboard = globalThis.navigator?.clipboard
) => {
  if (typeof address !== 'string' || !address.length) {
    throw new TypeError('A wallet address is required.');
  }
  if (typeof clipboard?.writeText !== 'function') {
    throw new Error('Clipboard access is unavailable.');
  }

  await clipboard.writeText(address);
};

export const normalizePlanKey = (value) =>
  value === 'active'
    ? 'pro'
    : typeof value === 'string' && Object.hasOwn(PLAN_PRICES, value)
      ? value
      : null;

export const createPlanSelectionStore = (
  storage,
  storageKey,
  eventTarget = globalThis
) => {
  let snapshot = null;
  let initialized = false;
  const listeners = new Set();
  const getSnapshot = () => {
    if (!initialized) {
      try {
        snapshot = normalizePlanKey(storage.getItem(storageKey));
      } catch (error) {
        console.error('Selected plan read error:', error);
        snapshot = null;
      }
      initialized = true;
    }
    return snapshot;
  };
  const subscribe = (listener) => {
    listeners.add(listener);
    const handleStorage = (event) => {
      if (event.key !== storageKey) return;
      initialized = false;
      getSnapshot();
      listeners.forEach((notify) => notify());
    };
    eventTarget.addEventListener?.('storage', handleStorage);
    return () => {
      listeners.delete(listener);
      eventTarget.removeEventListener?.('storage', handleStorage);
    };
  };
  const select = (value) => {
    const normalizedPlan = normalizePlanKey(value);
    if (!normalizedPlan) {
      throw new TypeError('A supported plan must be selected.');
    }

    snapshot = normalizedPlan;
    initialized = true;
    listeners.forEach((listener) => listener());
    storage.setItem(storageKey, normalizedPlan);
  };

  return { getSnapshot, subscribe, select };
};

export const buildSignupMetadata = ({
  firstName,
  lastName,
  username,
  dateOfBirth,
  country,
  language,
  currency,
  selectedPlan,
}) => {
  const plan = normalizePlanKey(selectedPlan);

  return {
    first_name: firstName.trim(),
    last_name: lastName.trim(),
    username: username.trim(),
    date_of_birth: dateOfBirth,
    country_code: normalizeCountryCode(country),
    preferred_language: language,
    currency_code: currency,
    ...(plan ? { selected_plan: plan } : {}),
  };
};

export const resolveAppLocale = (language, country) => {
  const languageCode = LANGUAGE_LOCALES[language] || 'en';
  const regionCode = normalizeCountryCode(country);
  return regionCode ? `${languageCode}-${regionCode}` : languageCode;
};

export const formatNumber = (value, locale, options = {}) => {
  const parsedValue = typeof value === 'string' && value.trim() !== ''
    ? Number(value)
    : value;
  if (!Number.isFinite(parsedValue)) return '';

  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
    ...options,
  }).format(parsedValue);
};

export const formatCurrency = (
  value,
  currency,
  locale,
  unavailableLabel = 'Price unavailable',
  options = {}
) => {
  const parsedValue = typeof value === 'string' && value.trim() !== ''
    ? Number(value)
    : value;
  if (!Number.isFinite(parsedValue)) return unavailableLabel;

  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
    ...options,
  }).format(parsedValue);
};

export const formatAssetAmount = (value, locale) =>
  formatNumber(value, locale, { maximumFractionDigits: 8 });

export const formatFinancialAmount = (value, locale) =>
  formatNumber(value, locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const formatDate = (value, locale) => {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? null
    : new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date);
};

export const formatDateTime = (value, locale) => {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? null
    : new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date);
};

export const getConversionEstimate = (
  amount,
  sourcePrice,
  destinationPrice
) => {
  if (typeof amount === 'string' && amount.trim() === '') return null;

  const quantity = Number(amount);
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    !Number.isFinite(sourcePrice) ||
    sourcePrice <= 0 ||
    !Number.isFinite(destinationPrice) ||
    destinationPrice <= 0
  ) {
    return null;
  }

  const estimatedAmount = (quantity * sourcePrice) / destinationPrice;
  return Number.isFinite(estimatedAmount) && estimatedAmount > 0
    ? estimatedAmount
    : null;
};

export const convertAmountDenomination = (
  amount,
  fromDenomination,
  toDenomination,
  assetPrice
) => {
  const parsedAmount =
    typeof amount === 'string' && amount.trim() !== ''
      ? Number(amount)
      : amount;
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) return null;
  if (fromDenomination === toDenomination) return parsedAmount;
  if (!Number.isFinite(assetPrice) || assetPrice <= 0) return null;
  if (fromDenomination === 'asset' && toDenomination === 'display') {
    const convertedAmount = parsedAmount * assetPrice;
    return Number.isFinite(convertedAmount) ? convertedAmount : null;
  }
  if (fromDenomination === 'display' && toDenomination === 'asset') {
    const convertedAmount = parsedAmount / assetPrice;
    return Number.isFinite(convertedAmount) ? convertedAmount : null;
  }
  return null;
};

const parseAssetAmountUnits = (amount, precision = 8) => {
  const text = typeof amount === 'number' && Number.isFinite(amount)
    ? String(amount)
    : typeof amount === 'string'
      ? amount.trim()
      : '';
  const match = /^(?:(\d+)(?:\.(\d+))?|\.(\d+))$/.exec(text);
  if (!match) return null;

  const wholePart = match[1] || '0';
  const fractionalPart = match[2] ?? match[3] ?? '';
  if (fractionalPart.length > precision) return null;
  const scale = 10n ** BigInt(precision);
  const units = BigInt(wholePart) * scale
    + BigInt(fractionalPart.padEnd(precision, '0') || '0');
  if (units <= 0n || units > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(units);
};

const assetAmountFromUnits = (units, precision = 8) =>
  units / Number(10n ** BigInt(precision));

const parseDepositFeePercentUnits = (feePercent) => {
  const text = typeof feePercent === 'number' && Number.isFinite(feePercent)
    ? String(feePercent)
    : typeof feePercent === 'string'
      ? feePercent.trim()
      : '';
  const match = /^(?:(\d+)(?:\.(\d{0,4}))?|\.(\d{1,4}))$/.exec(text);
  if (!match) return null;

  const wholePart = match[1] || '0';
  const fractionalPart = match[2] ?? match[3] ?? '';
  const units = BigInt(wholePart) * 10_000n
    + BigInt(fractionalPart.padEnd(4, '0') || '0');
  return units >= 0n && units < 1_000_000n ? units : null;
};

export const getDepositFeeDetails = (amount, feePercent, precision = 8) => {
  const grossUnits = parseAssetAmountUnits(amount, precision);
  const feePercentUnits = parseDepositFeePercentUnits(feePercent);
  if (grossUnits === null) return null;
  if (feePercentUnits === null) return null;

  const grossAmountUnits = BigInt(grossUnits);
  const feeUnits = Number(
    (grossAmountUnits * feePercentUnits + 500_000n) / 1_000_000n,
  );
  if (feeUnits >= grossUnits) return null;

  const grossAmount = assetAmountFromUnits(grossUnits, precision);
  const feeAmount = assetAmountFromUnits(feeUnits, precision);
  return {
    grossAmount,
    feeAmount,
    netAmount: assetAmountFromUnits(grossUnits - feeUnits, precision),
  };
};

export const getDisplayDepositFeeDetails = (amount, feePercent) => {
  const text = typeof amount === 'number' && Number.isFinite(amount)
    ? String(amount)
    : typeof amount === 'string'
      ? amount.trim()
      : '';
  const match = /^(?:(\d+)(?:\.(\d{0,2}))?|\.(\d{1,2}))$/.exec(text);
  if (!match) return null;
  const feePercentUnits = parseDepositFeePercentUnits(feePercent);
  if (feePercentUnits === null) return null;

  const wholePart = match[1] || '0';
  const fractionalPart = match[2] ?? match[3] ?? '';
  const grossUnits = BigInt(wholePart) * 100n
    + BigInt(fractionalPart.padEnd(2, '0') || '0');
  if (grossUnits <= 0n) return null;

  const feeUnits =
    (grossUnits * feePercentUnits + 500_000n) / 1_000_000n;
  if (feeUnits >= grossUnits) return null;

  return {
    grossAmount: Number(grossUnits) / 100,
    feeAmount: Number(feeUnits) / 100,
    netAmount: Number(grossUnits - feeUnits) / 100,
  };
};

export const normalizeDisplayAmountInput = (value) => {
  if (typeof value !== 'string' || value.trim() === '') return '';
  const normalized = value.trim().replace(/,/g, '');
  if (!/^(?:\d+(?:\.\d{0,2})?)$/.test(normalized)) return value;
  const [whole = '0', fraction = ''] = normalized.split('.');
  return `${whole}.${fraction.padEnd(2, '0')}`;
};

export const getWithdrawalFeeDetails = (amount) => {
  const amountUnits = parseAssetAmountUnits(amount);
  if (amountUnits === null) return null;

  const requestedAmount = assetAmountFromUnits(amountUnits);
  return {
    grossAmount: requestedAmount,
    feeAmount: 0,
    netAmount: requestedAmount,
  };
};

export const getTransactionPageResult = (rows, pageSize) => {
  if (!Array.isArray(rows) || !Number.isInteger(pageSize) || pageSize < 1) {
    throw new TypeError('Transaction rows and a positive page size are required.');
  }

  const data = rows.slice(0, pageSize);
  const lastTransaction = data.at(-1);
  return {
    data,
    hasMore: rows.length > pageSize,
    nextCursor: lastTransaction
      ? {
          created_at: lastTransaction.created_at,
          id: lastTransaction.id,
        }
      : null,
  };
};

export const buildTransactionCursorFilter = (cursor) => {
  if (
    !cursor ||
    typeof cursor.created_at !== 'string' ||
    !Number.isFinite(Date.parse(cursor.created_at)) ||
    typeof cursor.id !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      cursor.id
    )
  ) {
    throw new TypeError('A valid transaction cursor is required.');
  }

  return `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`;
};

export const filterTransactionsByType = (transactions, type) =>
  type === 'all'
    ? transactions
    : transactions.filter((transaction) => transaction.type === type);

export const getTransactionStatusPresentation = (
  status,
  { pendingDeposit = false } = {}
) => {
  const normalizedStatus = typeof status === 'string'
    ? status.trim().toLowerCase().replaceAll(/[_-]+/g, ' ')
    : '';
  const statusAliases = {
    complete: 'completed',
    successful: 'completed',
    cancelled: 'canceled',
  };
  const label = statusAliases[normalizedStatus] || normalizedStatus || 'Unknown';
  const isPendingDeposit = pendingDeposit && label === 'pending';
  const displayLabel = isPendingDeposit ? 'Processing' : label;
  const styles = {
    completed: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-400',
    pending: 'border-amber-500/20 bg-amber-500/10 text-amber-300',
    approved: 'border-cyan-500/20 bg-cyan-500/10 text-cyan-300',
    declined: 'border-rose-500/20 bg-rose-500/10 text-rose-300',
    verified: 'border-teal-500/20 bg-teal-500/10 text-teal-300',
    rejected: 'border-rose-500/20 bg-rose-500/10 text-rose-300',
    failed: 'border-rose-500/20 bg-rose-500/10 text-rose-300',
    processing: 'border-blue-500/20 bg-blue-500/10 text-blue-300',
    canceled: 'border-zinc-700 bg-zinc-800/60 text-zinc-300',
    refunded: 'border-violet-500/20 bg-violet-500/10 text-violet-300',
    reversed: 'border-violet-500/20 bg-violet-500/10 text-violet-300',
  };

  return {
    label: displayLabel,
    className: `inline-flex rounded-full border px-2 py-1 text-[10px] ${
      styles[isPendingDeposit ? 'processing' : label] ||
      'border-zinc-700 bg-zinc-800/60 text-zinc-300'
    }`,
  };
};

export const formatSupabaseError = (error, fallback = 'Request failed') => {
  const code = typeof error?.code === 'string' ? error.code : '';
  const message = typeof error?.message === 'string'
    ? error.message
    : '';
  const details = typeof error?.details === 'string'
    ? error.details
    : '';
  const hint = typeof error?.hint === 'string'
    ? error.hint
    : '';

  if (!code && !message && !details) return fallback;
  const parts = [];
  if (code) parts.push(code);
  if (message) parts.push(message);
  if (details && details !== message) parts.push(details);
  if (hint && hint !== message && hint !== details) parts.push(hint);
  return parts.join(' - ');
};

export const getAuthenticationErrorMessage = (error) => {
  const code = typeof error?.code === 'string' ? error.code.toLowerCase() : '';
  const message = typeof error?.message === 'string'
    ? error.message.toLowerCase()
    : '';

  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) {
    return 'Email not confirmed. Resend the confirmation email below.';
  }
  if (
    code === 'user_already_confirmed' ||
    message.includes('email already confirmed')
  ) {
    return 'Email is already confirmed. Try signing in.';
  }
  if (
    code === 'invalid_credentials' ||
    message.includes('invalid login credentials')
  ) {
    return 'Invalid email or password.';
  }
  if (
    code === 'user_already_exists' ||
    message.includes('user already registered') ||
    message.includes('user already exists')
  ) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (code === 'weak_password' || message.includes('password should be at least')) {
    return 'Password does not meet the requirements. Choose a stronger password and try again.';
  }
  if (
    code === 'over_email_send_rate_limit' ||
    code === 'too_many_requests' ||
    message.includes('rate limit') ||
    message.includes('too many requests')
  ) {
    return 'Too many requests. Please wait before trying again.';
  }
  if (
    code === 'otp_expired' ||
    code === 'session_not_found' ||
    message.includes('expired') ||
    message.includes('invalid token') ||
    message.includes('auth session missing')
  ) {
    return 'This link is invalid or has expired. Request a new link and try again.';
  }

  return 'Authentication could not be completed. Please try again.';
};

export const getPasswordRecoveryFailureKind = (urlValue) => {
  const url = new URL(urlValue, 'https://coinmaster.invalid');
  const hashParams = new URLSearchParams(url.hash.slice(1));
  const errorCode = url.searchParams.get('error_code') ||
    hashParams.get('error_code');
  const error = url.searchParams.get('error') || hashParams.get('error');

  if (!errorCode && !error) return null;
  return errorCode === 'otp_expired' ? 'expired' : 'verification_failed';
};

export const clearPasswordRecoveryCallbackFromUrl = (urlValue) => {
  const url = new URL(urlValue);
  const callbackParams = [
    'access_token',
    'code',
    'error',
    'error_code',
    'error_description',
    'expires_at',
    'expires_in',
    'provider_refresh_token',
    'provider_token',
    'refresh_token',
    'sb_flow_id',
    'state',
    'token_type',
    'type',
  ];

  const isRecoveryCallback = (params) =>
    ['access_token', 'code', 'error', 'error_code', 'refresh_token'].some(
      (param) => params.has(param)
    ) || params.get('type') === 'recovery';
  const queryHasCallbackParams = isRecoveryCallback(url.searchParams);
  if (queryHasCallbackParams) {
    for (const param of callbackParams) {
      url.searchParams.delete(param);
    }
  }

  const hash = url.hash.slice(1);
  const hashParams = new URLSearchParams(hash);
  const hashHasCallbackParams = isRecoveryCallback(hashParams);
  if (hashHasCallbackParams) {
    for (const param of callbackParams) {
      hashParams.delete(param);
    }
    url.hash = hashParams.size ? hashParams.toString() : '';
  }

  return url.toString();
};

const PASSWORD_RECOVERY_MAX_AGE_MS = 60 * 60 * 1000;

export const createPasswordRecoveryState = (
  userId,
  sessionExpiresAt,
  now = Date.now()
) => {
  const expiresAtFromSession = Number(sessionExpiresAt) * 1000;
  if (
    typeof userId !== 'string' ||
    userId.length === 0 ||
    !Number.isFinite(expiresAtFromSession) ||
    !Number.isFinite(now)
  ) {
    return null;
  }

  const expiresAt = Math.min(
    expiresAtFromSession,
    now + PASSWORD_RECOVERY_MAX_AGE_MS
  );
  return expiresAt > now
    ? { userId, startedAt: now, expiresAt }
    : null;
};

export const parsePasswordRecoveryState = (
  storedState,
  userId,
  now = Date.now()
) => {
  if (typeof storedState !== 'string' || typeof userId !== 'string') {
    return null;
  }

  try {
    const state = JSON.parse(storedState);
    if (
      !state ||
      state.userId !== userId ||
      !Number.isFinite(state.startedAt) ||
      !Number.isFinite(state.expiresAt) ||
      state.startedAt > now ||
      state.expiresAt <= now ||
      state.expiresAt > state.startedAt + PASSWORD_RECOVERY_MAX_AGE_MS
    ) {
      return null;
    }
    return state;
  } catch {
    return null;
  }
};

export const calculateSimpleMovingAverage = (values, period) => {
  if (!Array.isArray(values) || !Number.isInteger(period) || period < 1) {
    return [];
  }

  return values.map((value, index) => {
    if (index + 1 < period) return null;
    const window = values.slice(index + 1 - period, index + 1).map(Number);
    if (window.some((item) => !Number.isFinite(item))) return null;
    return window.reduce((sum, item) => sum + item, 0) / period;
  });
};

export const calculateRelativeStrengthIndex = (values, period = 14) => {
  if (
    !Array.isArray(values) ||
    !Number.isInteger(period) ||
    period < 1 ||
    values.length <= period
  ) {
    return Array.isArray(values) ? values.map(() => null) : [];
  }

  const prices = values.map(Number);
  if (prices.some((price) => !Number.isFinite(price))) {
    return prices.map(() => null);
  }

  const result = prices.map(() => null);
  let averageGain = 0;
  let averageLoss = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = prices[index] - prices[index - 1];
    averageGain += Math.max(change, 0);
    averageLoss += Math.max(-change, 0);
  }
  averageGain /= period;
  averageLoss /= period;

  const getRsi = () => {
    if (averageGain === 0 && averageLoss === 0) return 50;
    if (averageLoss === 0) return 100;
    const relativeStrength = averageGain / averageLoss;
    return 100 - 100 / (1 + relativeStrength);
  };
  result[period] = getRsi();

  for (let index = period + 1; index < prices.length; index += 1) {
    const change = prices[index] - prices[index - 1];
    averageGain =
      (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss =
      (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    result[index] = getRsi();
  }

  return result;
};
