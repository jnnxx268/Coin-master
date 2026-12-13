import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  buildSignupMetadata,
  calculateRelativeStrengthIndex,
  calculateSimpleMovingAverage,
  buildTransactionCursorFilter,
  createPlanSelectionStore,
  filterTransactionsByType,
  formatAssetAmount,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatFinancialAmount,
  formatNumber,
  getAuthenticationErrorMessage,
  getConversionEstimate,
  convertAmountDenomination,
  getDisplayDepositFeeDetails,
  getDepositAssetPrecision,
  getDeviceActivityLabel,
  getConfiguredDepositWallets,
  copyAddressToClipboard,
  normalizeDisplayAmountInput,
  formatSupabaseError,
  clearPasswordRecoveryCallbackFromUrl,
  createPasswordRecoveryState,
  getDepositFeeDetails,
  getWithdrawalFeeDetails,
  getPasswordRecoveryFailureKind,
  parsePasswordRecoveryState,
  getTransactionPageResult,
  getTransactionStatusPresentation,
  SUPPORTED_ASSET_NETWORKS,
  normalizePlanKey,
  PLAN_PRICES,
  PLAN_TRADING_CAPITAL,
  resolveAppLocale,
} from './product-utils.mjs';
import {
  COUNTRY_OPTIONS,
  DISPLAY_CURRENCIES,
  getCountryDefaultCurrency,
  getCountryDefaultLanguage,
  normalizeCountryCode,
} from './locale-data.mjs';

const translationSource = await readFile(
  new URL('./app-translations.js', import.meta.url),
  'utf8'
);
const {
  APP_TRANSLATION_KEYS,
  getAppTranslationKeyCounts,
  translateAppText,
} = await import(
  `data:text/javascript;base64,${Buffer.from(translationSource).toString('base64')}`
);

test('moving average and RSI return bounded indicators for complete price series', () => {
  assert.deepEqual(calculateSimpleMovingAverage([1, 2, 3, 4], 3), [
    null,
    null,
    2,
    3,
  ]);
  assert.deepEqual(calculateRelativeStrengthIndex([1, 2, 3, 2, 1], 2), [
    null,
    null,
    100,
    50,
    25,
  ]);
  assert.deepEqual(calculateRelativeStrengthIndex([5, 5, 5], 2), [
    null,
    null,
    50,
  ]);
});

test('plan selection persists, validates, and reaches signup metadata without billing', () => {
  const savedValues = new Map();
  const storage = {
    getItem: (key) => savedValues.get(key) ?? null,
    setItem: (key, value) => savedValues.set(key, value),
  };
  const firstStore = createPlanSelectionStore(storage, 'selected-plan', {});
  assert.deepEqual(PLAN_PRICES, {
    free: 0,
    starter: 12,
    pro: 29,
    advanced: 59,
  });
  assert.deepEqual(PLAN_TRADING_CAPITAL, {
    free: 5,
    starter: 20,
    pro: 55,
    advanced: 180,
  });
  assert.equal(normalizePlanKey('active'), 'pro');
  assert.equal(normalizePlanKey('unlisted'), null);
  firstStore.select('active');
  assert.equal(savedValues.get('selected-plan'), 'pro');
  assert.equal(
    createPlanSelectionStore(storage, 'selected-plan', {}).getSnapshot(),
    'pro'
  );
  assert.deepEqual(buildSignupMetadata({
    firstName: 'Ada',
    lastName: 'Lovelace',
    username: 'ada_l',
    dateOfBirth: '1990-12-10',
    country: 'CA',
    language: 'French',
    currency: 'CAD',
    selectedPlan: 'advanced',
  }), {
    first_name: 'Ada',
    last_name: 'Lovelace',
    username: 'ada_l',
    date_of_birth: '1990-12-10',
    country_code: 'CA',
    preferred_language: 'French',
    currency_code: 'CAD',
    selected_plan: 'advanced',
  });
  assert.deepEqual(buildSignupMetadata({
    firstName: 'Ada',
    lastName: 'Lovelace',
    username: 'ada_l',
    dateOfBirth: '1990-12-10',
    country: 'Canada',
    language: 'English',
    currency: 'USD',
    selectedPlan: null,
  }), {
    first_name: 'Ada',
    last_name: 'Lovelace',
    username: 'ada_l',
    date_of_birth: '1990-12-10',
    country_code: 'CA',
    preferred_language: 'English',
    currency_code: 'USD',
  });
});

test('country and currency choices come from comprehensive ISO data', () => {
  assert.ok(COUNTRY_OPTIONS.length > 240);
  assert.ok(DISPLAY_CURRENCIES.length > 100);
  assert.equal(normalizeCountryCode('Nigeria'), 'NG');
  assert.equal(getCountryDefaultCurrency('NG'), 'NGN');
  assert.equal(getCountryDefaultLanguage('FR'), 'French');
});

test('conversion estimate requires positive quantity and both valid prices', () => {
  assert.equal(getConversionEstimate('0.5', 60000, 3000), 10);
  for (const [amount, source, destination] of [
    ['', 1, 1],
    ['not-a-number', 1, 1],
    ['0', 1, 1],
    ['-1', 1, 1],
    ['1', 0, 1],
    ['1', 1, Number.NaN],
    ['1', 1, 0],
  ]) {
    assert.equal(getConversionEstimate(amount, source, destination), null);
  }
});

test('deposit fees honor explicit rates and asset precision', () => {
  for (const [amount, feeAmount, netAmount] of [
    ['100', 7, 93],
    ['200', 14, 186],
    ['300', 21, 279],
    ['500', 35, 465],
    ['1000', 70, 930],
    ['0.50', 0.035, 0.465],
  ]) {
    const details = getDepositFeeDetails(amount, 7);
    assert.deepEqual(details, {
      grossAmount: Number(amount),
      feeAmount,
      netAmount,
    });
    assert.equal(
      details.grossAmount,
      details.feeAmount + details.netAmount
    );
  }
  for (const amount of ['', '0', '-1', 'invalid', 'Infinity', '0.000000001']) {
    assert.equal(getDepositFeeDetails(amount, 7), null);
  }
  assert.deepEqual(getDepositFeeDetails('0.001', 7), {
    grossAmount: 0.001,
    feeAmount: 0.00007,
    netAmount: 0.00093,
  });
  assert.deepEqual(getDepositFeeDetails('0.50', 7), {
    grossAmount: 0.5,
    feeAmount: 0.035,
    netAmount: 0.465,
  });
  assert.equal(getDepositFeeDetails('1.00', null), null);
  for (const rate of [-1, 100, '1.00001', 'invalid']) {
    assert.equal(getDepositFeeDetails('1.00', rate), null);
  }
  assert.deepEqual(getDepositFeeDetails('1.000001', 10, 6), {
    grossAmount: 1.000001,
    feeAmount: 0.1,
    netAmount: 0.900001,
  });
  assert.equal(getDepositFeeDetails('1.0000001', 10, 6), null);
  assert.deepEqual(getDepositFeeDetails('0.000003', 50, 6), {
    grossAmount: 0.000003,
    feeAmount: 0.000002,
    netAmount: 0.000001,
  });
});

test('Supabase errors include code, message, details and hint', () => {
  assert.equal(
    formatSupabaseError({
      code: '42501',
      message: 'permission denied',
      details: 'table transactions',
      hint: 'Grant SELECT',
    }),
    '42501 - permission denied - table transactions - Grant SELECT',
  );
  assert.equal(formatSupabaseError({}, 'Request failed'), 'Request failed');
});

test('amount denomination conversion validates prices and keeps asset units independent', () => {
  assert.equal(convertAmountDenomination('2', 'asset', 'display', 50000), 100000);
  assert.equal(convertAmountDenomination('100000', 'display', 'asset', 50000), 2);
  assert.equal(convertAmountDenomination('2', 'asset', 'asset', null), 2);
  assert.equal(convertAmountDenomination('2', 'asset', 'display', 0), null);
  assert.equal(convertAmountDenomination('invalid', 'display', 'asset', 50000), null);
  assert.equal(convertAmountDenomination('0', 'asset', 'display', 50000), null);
});

test('display currency input preserves cents and computes the deposit fee', () => {
  assert.equal(normalizeDisplayAmountInput('100'), '100.00');
  assert.equal(normalizeDisplayAmountInput('100.0'), '100.00');
  assert.equal(normalizeDisplayAmountInput('100.00'), '100.00');
  assert.equal(normalizeDisplayAmountInput('100.123'), '100.123');
  assert.equal(normalizeDisplayAmountInput(''), '');
  assert.deepEqual(getDisplayDepositFeeDetails('100.00', 7), {
    grossAmount: 100,
    feeAmount: 7,
    netAmount: 93,
  });
  assert.deepEqual(getDisplayDepositFeeDetails('0.50', 7), {
    grossAmount: 0.5,
    feeAmount: 0.04,
    netAmount: 0.46,
  });
  assert.equal(getDisplayDepositFeeDetails('100.001', 7), null);
  assert.equal(getDisplayDepositFeeDetails('100.00', null), null);
});

test('deposit pair support and precision match the active network set', () => {
  assert.deepEqual(SUPPORTED_ASSET_NETWORKS, {
    BTC: ['Bitcoin'],
    ETH: ['Ethereum (ERC20)'],
    USDT: ['TRON (TRC20)'],
    USDC: ['Ethereum (ERC20)'],
    LTC: ['Litecoin'],
    BNB: ['BNB Smart Chain (BEP20)'],
    SOL: ['Solana'],
  });
  assert.equal(getDepositAssetPrecision('USDT', 'TRON (TRC20)'), 6);
  assert.equal(getDepositAssetPrecision('USDC', 'Ethereum (ERC20)'), 6);
  assert.equal(getDepositAssetPrecision('USDT', 'Ethereum (ERC20)'), null);
  assert.equal(getDepositAssetPrecision('USDC', 'Solana'), null);
});

test('device activity labels use available model or coarse device hints', () => {
  assert.equal(getDeviceActivityLabel({ model: 'iPhone 12' }), 'iPhone 12');
  assert.equal(getDeviceActivityLabel({ platform: 'iPhone' }), 'iPhone');
  assert.equal(getDeviceActivityLabel({ mobile: true }), 'Mobile device');
  assert.equal(getDeviceActivityLabel({ mobile: false }), 'Desktop device');
  assert.equal(getDeviceActivityLabel(), 'Unknown device');
  assert.equal(
    getDeviceActivityLabel({ model: ' \n ', mobile: undefined }),
    'Unknown device',
  );
  assert.equal(getDeviceActivityLabel({ model: 'x'.repeat(100) }).length, 80);
});

test('subscription wallet options reuse configured supported deposit destinations', () => {
  const wallets = getConfiguredDepositWallets([
    {
      asset: 'BTC',
      network: 'Bitcoin',
      address: 'bc1qconfigureddepositaddress',
    },
    {
      asset: 'PRY',
      network: 'CoinMaster',
      address: 'pry-address-is-not-a-deposit-wallet',
    },
  ]);

  assert.deepEqual(wallets, [
    {
      asset: 'BTC',
      network: 'Bitcoin',
      address: 'bc1qconfigureddepositaddress',
    },
  ]);
  assert.throws(
    () => getConfiguredDepositWallets({}),
    /must be an array/
  );
});

test('address copying preserves the exact configured value and reports clipboard failures', async () => {
  const address = '  exact-wallet-address  ';
  const copied = [];
  await copyAddressToClipboard(address, {
    writeText: async (value) => copied.push(value),
  });
  assert.deepEqual(copied, [address]);
  await assert.rejects(
    copyAddressToClipboard(address, {
      writeText: async () => {
        throw new Error('permission denied');
      },
    }),
    /permission denied/
  );
  await assert.rejects(copyAddressToClipboard('', { writeText: async () => {} }));
});

test('withdrawals keep the full requested amount with no processing fee', () => {
  for (const amount of ['100', '200', '500', '1.05']) {
    assert.deepEqual(getWithdrawalFeeDetails(amount), {
      grossAmount: Number(amount),
      feeAmount: 0,
      netAmount: Number(amount),
    });
  }
  for (const amount of ['', '0', '-1', 'invalid', '1.000000001']) {
    assert.equal(getWithdrawalFeeDetails(amount), null);
  }
  assert.deepEqual(getWithdrawalFeeDetails('1.001'), {
    grossAmount: 1.001,
    feeAmount: 0,
    netAmount: 1.001,
  });
});

test('number, asset, currency, and date formatting honor the selected locale', () => {
  for (const [language, country, expectedLocale] of [
    ['English', 'Nigeria', 'en-NG'],
    ['French', 'France', 'fr-FR'],
    ['Spanish', 'Spain', 'es-ES'],
    ['Portuguese', 'Brazil', 'pt-BR'],
    ['German', 'Germany', 'de-DE'],
  ]) {
    const locale = resolveAppLocale(language, country);
    assert.equal(locale, expectedLocale);
    assert.equal(
      formatNumber(1234.5, locale),
      new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(1234.5)
    );
    assert.ok(formatCurrency(1234.5, 'USD', locale));
  }

  const locale = resolveAppLocale('German', 'Germany');
  assert.equal(locale, 'de-DE');
  assert.match(formatNumber(1234.5, locale), /1\.234,5/);
  assert.match(formatAssetAmount(0.123456789, locale), /0,12345679/);
  assert.equal(formatFinancialAmount(1, locale), '1,00');
  assert.match(formatCurrency(1234.5, 'EUR', locale), /1\.234,50/);
  assert.equal(formatCurrency(Number.NaN, 'EUR', locale), 'Price unavailable');
  assert.ok(formatDate('2026-01-02T03:04:00Z', locale));
  assert.ok(formatDateTime('2026-01-02T03:04:00Z', locale));
  assert.equal(formatDate('not-a-date', locale), null);
  assert.equal(formatDateTime(null, locale), null);
  assert.equal(resolveAppLocale('English', 'Other / not listed'), 'en');
});

test('transaction pages and type filters use a stable timestamp-plus-id cursor', () => {
  const rows = [
    { id: '00000000-0000-4000-8000-000000000001', created_at: '2026-04-04T00:00:00Z', type: 'transfer_sent' },
    { id: '00000000-0000-4000-8000-000000000002', created_at: '2026-04-04T00:00:00Z', type: 'transfer_received' },
    { id: '00000000-0000-4000-8000-000000000003', created_at: '2026-04-03T00:00:00Z', type: 'transfer_sent' },
  ];
  const page = getTransactionPageResult(rows, 2);

  assert.deepEqual(page.data, rows.slice(0, 2));
  assert.equal(page.hasMore, true);
  assert.deepEqual(page.nextCursor, {
    created_at: rows[1].created_at,
    id: rows[1].id,
  });
  assert.equal(
    buildTransactionCursorFilter(page.nextCursor),
    `created_at.lt.${rows[1].created_at},and(created_at.eq.${rows[1].created_at},id.lt.${rows[1].id})`
  );
  assert.deepEqual(filterTransactionsByType(rows, 'transfer_sent'), [
    rows[0],
    rows[2],
  ]);
  assert.throws(() => buildTransactionCursorFilter({ created_at: 'x', id: 'x' }));
  assert.equal(getTransactionPageResult([], 20).hasMore, false);
});

test('transaction status presentation preserves status distinctions and aliases', () => {
  assert.equal(getTransactionStatusPresentation('pending').label, 'pending');
  assert.equal(getTransactionStatusPresentation('failed').label, 'failed');
  assert.equal(getTransactionStatusPresentation('complete').label, 'completed');
  assert.equal(getTransactionStatusPresentation('in-review').label, 'in review');
  const pendingDeposit = getTransactionStatusPresentation('pending', {
    pendingDeposit: true,
  });
  assert.equal(pendingDeposit.label, 'Processing');
  assert.match(pendingDeposit.className, /blue/);
  assert.notEqual(
    getTransactionStatusPresentation('pending').className,
    getTransactionStatusPresentation('completed').className
  );
  assert.notEqual(
    getTransactionStatusPresentation('approved').className,
    getTransactionStatusPresentation('declined').className
  );
  assert.match(
    getTransactionStatusPresentation('declined').className,
    /rose/
  );
});

test('authentication errors and reset-link states remain distinguishable', () => {
  assert.equal(
    getAuthenticationErrorMessage({ code: 'email_not_confirmed' }),
    'Email not confirmed. Resend the confirmation email below.'
  );
  assert.equal(
    getAuthenticationErrorMessage({ code: 'invalid_credentials' }),
    'Invalid email or password.'
  );
  assert.equal(
    getPasswordRecoveryFailureKind('https://coinmaster.invalid/?error_code=otp_expired'),
    'expired'
  );
  assert.equal(
    getPasswordRecoveryFailureKind('https://coinmaster.invalid/#error=access_denied'),
    'verification_failed'
  );
  assert.equal(
    getPasswordRecoveryFailureKind('https://coinmaster.invalid/'),
    null
  );
});

test('password recovery callback errors are removed without dropping unrelated URL state', () => {
  assert.equal(
    clearPasswordRecoveryCallbackFromUrl(
      'https://coinmaster.invalid/auth?error_code=otp_expired&tab=login#section'
    ),
    'https://coinmaster.invalid/auth?tab=login#section'
  );
  assert.equal(
    clearPasswordRecoveryCallbackFromUrl(
      'https://coinmaster.invalid/auth?next=%2Faccount#access_token=secret&type=recovery&view=reset'
    ),
    'https://coinmaster.invalid/auth?next=%2Faccount#view=reset'
  );
  assert.equal(
    clearPasswordRecoveryCallbackFromUrl(
      'https://coinmaster.invalid/auth?tab=login#/account'
    ),
    'https://coinmaster.invalid/auth?tab=login#/account'
  );
  assert.equal(
    clearPasswordRecoveryCallbackFromUrl(
      'https://coinmaster.invalid/auth?type=account'
    ),
    'https://coinmaster.invalid/auth?type=account'
  );
});

test('password recovery state is bounded, user-scoped, and refresh-safe', () => {
  const now = 1_000_000;
  const state = createPasswordRecoveryState(
    'user-1',
    (now + 90 * 60 * 1000) / 1000,
    now
  );

  assert.equal(state.expiresAt, now + 60 * 60 * 1000);
  assert.deepEqual(
    parsePasswordRecoveryState(JSON.stringify(state), 'user-1', now + 1),
    state
  );
  assert.equal(
    parsePasswordRecoveryState(JSON.stringify(state), 'user-2', now + 1),
    null
  );
  assert.equal(
    parsePasswordRecoveryState(JSON.stringify(state), 'user-1', state.expiresAt),
    null
  );
  assert.equal(createPasswordRecoveryState('user-1', now / 1000, now), null);
});

test('new product strings are translated consistently in all five languages', () => {
  const keyCounts = Object.values(getAppTranslationKeyCounts());
  assert.equal(new Set(keyCounts).size, 1);

  for (const language of [
    'English',
    'French',
    'Spanish',
    'Portuguese',
    'German',
  ]) {
    for (const key of [
      'Selected plan',
      'From asset',
      'To asset',
      'Estimated receive',
      'Enter a valid amount',
      'Last updated',
      'Prices updated',
      'Triggered at',
    ]) {
      if (language !== 'English') {
        assert.notEqual(translateAppText(language, key), key);
      }
    }
  }

  for (const key of [
    'Backend',
    'Withdrawal Requests',
    'Deposit Requests',
    'Processing History',
    'Net amount after fees',
    'CoinMaster processing fee (7%)',
    'Net deposit amount',
    'Copy Address',
    'Could not copy address. Copy it manually.',
    'Done',
    'Cryptocurrency',
    'No configured cryptocurrency wallets are available.',
    'Could not load configured cryptocurrency wallets. Please try again.',
    'Select a configured cryptocurrency wallet.',
    'Plan change pending review. Your plan will activate once approved.',
    'Crypto transfer',
    'Convert supported assets at live reference prices. Your CoinMaster balances and transaction history will be updated.',
    'Confirm conversion',
    'Your balances and transaction records will be updated. No external transfer will occur.',
    'Server-authorized positions using approved virtual trading capital',
    'Proposed starting rules are configurable but have not been backtested or enabled for autonomous operation. No external exchange or real-money order is connected.',
    'No open positions',
    'Withdrawal requests are reviewed by an administrator. The requested amount is reserved until an administrator approves or declines the request.',
    'Device Activity',
    'Device ID',
    'Device',
    'Login status',
    'First visit',
    'Last visit',
    'Last activity',
    'Total visits',
    'Total devices',
    'Visit history',
    'View visit history',
    'Hide visit history',
    'Unknown device',
    'Mobile device',
    'Desktop device',
    'Anonymous',
    'Logged in',
    'No device activity found.',
    'No visits found.',
    'Load more devices',
    'Load more visits',
    'Device activity could not be loaded.',
    'Visit records are kept for 12 months; device records are deleted after 24 months of inactivity.',
    'Account',
    'Deposit approved and credited.',
    'Deposit failed.',
    'Withdrawal completed.',
    'Withdrawal failed and reserved balance released.',
    'Section information',
    'Contact Support for information about this section.',
    'Wallet quantities and public market prices.',
    'Withdrawals are currently unavailable. Please contact our support team for assistance. We apologise for the inconvenience.',
  ]) {
    assert.ok(APP_TRANSLATION_KEYS.includes(key), `Missing translation key: ${key}`);
    for (const language of ['French', 'Spanish', 'Portuguese', 'German']) {
      if (key !== 'Backend') {
        assert.notEqual(translateAppText(language, key), key, `${language} is missing: ${key}`);
      }
    }
  }
});
