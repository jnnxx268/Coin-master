\set ON_ERROR_STOP on

INSERT INTO public.deposit_destinations (
  user_id,
  asset,
  network,
  address,
  provider,
  active
)
SELECT
  NULL,
  'BTC',
  'Bitcoin',
  'bc1q-complete-deposit-workflow-address-12345',
  'CoinMaster',
  true
WHERE NOT EXISTS (
  SELECT 1
  FROM public.deposit_destinations
  WHERE user_id IS NULL
    AND asset = 'BTC'
    AND network = 'Bitcoin'
);
UPDATE public.deposit_destinations
SET address = 'bc1q-complete-deposit-workflow-address-12345',
    active = true,
    updated_at = clock_timestamp()
WHERE user_id IS NULL
  AND asset = 'BTC'
  AND network = 'Bitcoin';

INSERT INTO public.deposit_destinations (
  user_id,
  asset,
  network,
  address,
  provider,
  active
)
VALUES
  (NULL, 'ETH', 'Ethereum (ERC20)', 'eth-erc20-reference-address-12345', 'CoinMaster', true),
  (NULL, 'USDT', 'TRON (TRC20)', 'usdt-tron-reference-address-12345', 'CoinMaster', true),
  (NULL, 'USDT', 'Ethereum (ERC20)', 'inactive-usdt-erc20-address', 'CoinMaster', false),
  (NULL, 'USDC', 'Ethereum (ERC20)', 'usdc-erc20-reference-address-12345', 'CoinMaster', true),
  (NULL, 'USDC', 'Solana', 'inactive-usdc-solana-address', 'CoinMaster', false),
  (NULL, 'LTC', 'Litecoin', 'ltc-reference-address-12345', 'CoinMaster', true),
  (NULL, 'BNB', 'BNB Smart Chain (BEP20)', 'bnb-reference-address-12345', 'CoinMaster', true),
  (NULL, 'SOL', 'Solana', 'sol-reference-address-12345', 'CoinMaster', true)
ON CONFLICT (
  (COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid)),
  asset,
  network
) DO UPDATE SET
  address = EXCLUDED.address,
  provider = EXCLUDED.provider,
  active = EXCLUDED.active,
  updated_at = clock_timestamp();

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '80000000-0000-0000-0000-000000000008',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"80000000-0000-0000-0000-000000000008","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
DO $assert_unconfigured_fee_blocks_deposits$
BEGIN
  BEGIN
    PERFORM public.create_deposit_request(
      'BTC',
      'Bitcoin',
      0.001,
      7,
      'f3000000-0000-0000-0000-000000000280'
    );
    RAISE EXCEPTION 'Deposit request unexpectedly succeeded without a fee';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Deposit fees are not configured.' THEN
        RAISE;
      END IF;
  END;
END;
$assert_unconfigured_fee_blocks_deposits$;
RESET ROLE;
COMMIT;

DO $assert_deposit_rpc_contracts_and_privileges$
BEGIN
  IF to_regprocedure(
       'public.create_deposit_request(text,text,numeric,uuid)'
     ) IS NOT NULL
     OR to_regprocedure(
       'public.create_deposit_request(text,numeric,uuid)'
     ) IS NOT NULL
     OR NOT has_function_privilege(
       'authenticated',
       'public.create_deposit_request(text,text,numeric,numeric,uuid)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'anon',
       'public.create_deposit_request(text,text,numeric,numeric,uuid)',
       'EXECUTE'
     )
     OR NOT has_function_privilege(
       'authenticated',
       'public.get_deposit_fee_config()',
       'EXECUTE'
     )
     OR NOT has_function_privilege(
       'authenticated',
       'public.set_deposit_fee_config(numeric,uuid)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'anon',
       'public.set_deposit_fee_config(numeric,uuid)',
       'EXECUTE'
     )
     OR has_table_privilege(
       'authenticated',
       'public.deposit_fee_settings',
       'SELECT'
     ) THEN
    RAISE EXCEPTION
      'Deposit RPC signatures or fee configuration privileges are unsafe';
  END IF;
END;
$assert_deposit_rpc_contracts_and_privileges$;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);
SELECT public.set_deposit_fee_config(
  7,
  'f6000000-0000-0000-0000-000000000280'
);
SELECT public.set_deposit_fee_config(
  7,
  'f6000000-0000-0000-0000-000000000280'
);
DO $assert_invalid_deposit_fee_rejected$
BEGIN
  BEGIN
    PERFORM public.set_deposit_fee_config(
      100,
      'f6000000-0000-0000-0000-000000000289'
    );
    RAISE EXCEPTION 'A deposit fee of 100 percent was accepted';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'A valid deposit fee percentage is required.' THEN
        RAISE;
      END IF;
  END;
END;
$assert_invalid_deposit_fee_rejected$;
RESET ROLE;
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '80000000-0000-0000-0000-000000000008',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"80000000-0000-0000-0000-000000000008","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);

DO $assert_btc_reference$
DECLARE
  v_reference jsonb;
BEGIN
  v_reference := public.get_internal_deposit_reference('BTC', 'Bitcoin');
  IF v_reference ->> 'asset' <> 'BTC'
     OR v_reference ->> 'network' <> 'Bitcoin'
     OR v_reference ->> 'address'
       <> 'bc1q-complete-deposit-workflow-address-12345' THEN
    RAISE EXCEPTION 'BTC internal deposit reference lookup failed';
  END IF;
END;
$assert_btc_reference$;

DO $assert_active_and_inactive_references$
DECLARE
  v_reference jsonb;
  v_expected record;
BEGIN
  FOR v_expected IN
    SELECT *
    FROM (VALUES
      ('BTC', 'Bitcoin', 'bc1q-complete-deposit-workflow-address-12345'),
      ('ETH', 'Ethereum (ERC20)', 'eth-erc20-reference-address-12345'),
      ('USDT', 'TRON (TRC20)', 'usdt-tron-reference-address-12345'),
      ('USDC', 'Ethereum (ERC20)', 'usdc-erc20-reference-address-12345'),
      ('LTC', 'Litecoin', 'ltc-reference-address-12345'),
      ('BNB', 'BNB Smart Chain (BEP20)', 'bnb-reference-address-12345'),
      ('SOL', 'Solana', 'sol-reference-address-12345')
    ) AS expected(asset, network, address)
  LOOP
    v_reference := public.get_internal_deposit_reference(
      v_expected.asset,
      v_expected.network
    );
    IF v_reference ->> 'asset' <> v_expected.asset
       OR v_reference ->> 'network' <> v_expected.network
       OR v_reference ->> 'address' <> v_expected.address THEN
      RAISE EXCEPTION
        'Reference lookup failed for % / %',
        v_expected.asset,
        v_expected.network;
    END IF;
  END LOOP;

  BEGIN
    PERFORM public.get_internal_deposit_reference(
      'USDT',
      'Ethereum (ERC20)'
    );
    RAISE EXCEPTION 'Inactive USDT/ERC20 reference unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Select a supported asset and network.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.get_internal_deposit_reference(
      'USDC',
      'Solana'
    );
    RAISE EXCEPTION 'Inactive USDC/Solana reference unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Select a supported asset and network.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.create_deposit_request(
      'USDT',
      'Ethereum (ERC20)',
      1,
      7,
      'f3000000-0000-0000-0000-000000000283'
    );
    RAISE EXCEPTION 'USDT/ERC20 deposit request unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Select a supported asset and network.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.create_deposit_request(
      'USDC',
      'Solana',
      1,
      7,
      'f3000000-0000-0000-0000-000000000284'
    );
    RAISE EXCEPTION 'USDC/Solana deposit request unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Select a supported asset and network.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.create_deposit_request(
      'USDT',
      'TRON (TRC20)',
      1.0000001,
      7,
      'f3000000-0000-0000-0000-000000000285'
    );
    RAISE EXCEPTION 'A seven-decimal USDT amount unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <>
        'Enter an amount with no more than 6 decimal places.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.set_deposit_fee_config(
      8,
      'f6000000-0000-0000-0000-000000000285'
    );
    RAISE EXCEPTION 'A non-admin changed the deposit fee';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Admin access required.' THEN
        RAISE;
      END IF;
  END;
END;
$assert_active_and_inactive_references$;

SELECT public.create_deposit_request(
  'BTC',
  'Bitcoin',
  0.001,
  7,
  'f3000000-0000-0000-0000-000000000281'
) AS approved_deposit_result;
SELECT public.create_deposit_request(
  'BTC',
  'Bitcoin',
  0.001,
  7,
  'f3000000-0000-0000-0000-000000000281'
) AS approved_deposit_replay;

SELECT id AS complete_approved_request_id
FROM public.deposit_requests
WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000281'
\gset

DO $assert_submission_transaction_and_notification$
DECLARE
  v_request_id uuid;
BEGIN
  SELECT id INTO v_request_id
  FROM public.deposit_requests
  WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000281';
  IF (SELECT count(id)
      FROM public.deposit_requests
      WHERE id = v_request_id) <> 1
     OR (SELECT count(*)
         FROM public.transactions
         WHERE request_kind = 'deposit'
           AND request_id = v_request_id) <> 1
     OR (SELECT status
         FROM public.transactions
         WHERE request_kind = 'deposit'
           AND request_id = v_request_id) <> 'pending'
     OR (SELECT fee_percent
         FROM public.deposit_requests
         WHERE id = v_request_id) <> 7
     OR (SELECT fee_amount
         FROM public.deposit_requests
         WHERE id = v_request_id) <> 0.00007
     OR (SELECT net_amount
         FROM public.deposit_requests
         WHERE id = v_request_id) <> 0.00093
     OR NOT EXISTS (
       SELECT 1
       FROM public.notifications
       WHERE user_id = '80000000-0000-0000-0000-000000000008'
         AND title = 'Deposit request submitted'
         AND read_at IS NULL
     ) THEN
    RAISE EXCEPTION
      'Deposit submission did not create one pending transaction and notification';
  END IF;
END;
$assert_submission_transaction_and_notification$;

DO $assert_normal_user_rls$
DECLARE
  v_other_visible integer;
  v_own_visible integer;
BEGIN
  SELECT count(*)
  INTO v_other_visible
  FROM public.transactions
  WHERE user_id = '10000000-0000-0000-0000-000000000001';
  SELECT count(*)
  INTO v_own_visible
  FROM public.transactions
  WHERE user_id = '80000000-0000-0000-0000-000000000008';
  IF v_other_visible <> 0
     OR v_own_visible < 1 THEN
    RAISE EXCEPTION
      'Transaction RLS did not isolate normal users to their own records';
  END IF;
END;
$assert_normal_user_rls$;

DO $assert_notification_read_state$
DECLARE
  v_notification_id uuid;
  v_read_at timestamptz;
BEGIN
  SELECT id
  INTO v_notification_id
  FROM public.notifications
  WHERE user_id = '80000000-0000-0000-0000-000000000008'
    AND title = 'Deposit request submitted'
  ORDER BY created_at DESC
  LIMIT 1;
  IF v_notification_id IS NULL THEN
    RAISE EXCEPTION 'Submission notification was not found';
  END IF;

  v_read_at := public.mark_notification_read(v_notification_id);
  IF v_read_at IS NULL
     OR (SELECT read_at
         FROM public.notifications
         WHERE id = v_notification_id) IS NULL THEN
    RAISE EXCEPTION 'Notification read state was not persisted';
  END IF;
END;
$assert_notification_read_state$;

RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);
SELECT public.set_deposit_fee_config(
  8,
  'f6000000-0000-0000-0000-000000000286'
);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '80000000-0000-0000-0000-000000000008',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"80000000-0000-0000-0000-000000000008","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
DO $assert_deposit_replay_keeps_original_fee$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.create_deposit_request(
    'BTC',
    'Bitcoin',
    0.001,
    8,
    'f3000000-0000-0000-0000-000000000281'
  );
  IF (v_result ->> 'fee_percent')::numeric <> 7
     OR (v_result ->> 'fee_amount')::numeric <> 0.00007
     OR (v_result ->> 'net_amount')::numeric <> 0.00093 THEN
    RAISE EXCEPTION
      'An idempotent retry did not retain the original deposit fee';
  END IF;
END;
$assert_deposit_replay_keeps_original_fee$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);
SELECT public.set_deposit_fee_config(
  7,
  'f6000000-0000-0000-0000-000000000287'
);
RESET ROLE;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);
SELECT set_config(
  'test.complete_approved_request_id',
  :'complete_approved_request_id',
  true
);
DO $assert_admin_review_has_original_fee_and_address$
DECLARE
  v_request record;
BEGIN
  SELECT *
  INTO v_request
  FROM public.get_backend_requests_with_details(
    'deposit',
    'pending',
    '',
    100,
    0
  )
  WHERE request_id =
    current_setting('test.complete_approved_request_id')::uuid;
  IF v_request.request_id IS NULL
     OR v_request.fee_percent <> 7
     OR v_request.destination_address
       <> 'bc1q-complete-deposit-workflow-address-12345' THEN
    RAISE EXCEPTION
      'Admin deposit review did not return the saved rate and complete address';
  END IF;
END;
$assert_admin_review_has_original_fee_and_address$;
SELECT public.approve_deposit_request(
  :'complete_approved_request_id',
  'f6000000-0000-0000-0000-000000000281'
) AS approval_result;
SELECT public.approve_deposit_request(
  :'complete_approved_request_id',
  'f6000000-0000-0000-0000-000000000281'
) AS approval_replay;
RESET ROLE;
COMMIT;

DO $assert_approval_once$
DECLARE
  v_request_id uuid;
BEGIN
  SELECT id INTO v_request_id
  FROM public.deposit_requests
  WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000281';
  IF (SELECT count(*)
      FROM public.ledger_entries
      WHERE request_kind = 'deposit'
        AND request_id = v_request_id
        AND entry_type = 'deposit_credit') <> 1
     OR (SELECT status
         FROM public.deposit_requests
         WHERE id = v_request_id) <> 'completed'
     OR (SELECT status
         FROM public.transactions
         WHERE request_kind = 'deposit'
           AND request_id = v_request_id) <> 'completed'
     OR NOT EXISTS (
       SELECT 1
       FROM public.notifications
       WHERE user_id = '80000000-0000-0000-0000-000000000008'
         AND title = 'Deposit approved'
         AND read_at IS NULL
     ) THEN
    RAISE EXCEPTION
      'Deposit approval did not credit once and create an approval notification';
  END IF;
END;
$assert_approval_once$;

BEGIN;
SAVEPOINT duplicate_credit_preflight;
UPDATE public.deposit_requests
SET status = 'pending'
WHERE id = :'complete_approved_request_id';
UPDATE public.transactions
SET status = 'pending'
WHERE request_kind = 'deposit'
  AND request_id = :'complete_approved_request_id';
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);
SELECT set_config(
  'test.complete_approved_request_id',
  :'complete_approved_request_id',
  true
);
DO $assert_duplicate_ledger_credit_rejected$
BEGIN
  BEGIN
    PERFORM public.approve_deposit_request(
      current_setting('test.complete_approved_request_id')::uuid,
      'f6000000-0000-0000-0000-000000000288'
    );
    RAISE EXCEPTION 'A deposit with an existing ledger credit was approved';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <>
        'The deposit already has a credit entry and requires reconciliation.' THEN
        RAISE;
      END IF;
  END;
END;
$assert_duplicate_ledger_credit_rejected$;
RESET ROLE;
ROLLBACK TO SAVEPOINT duplicate_credit_preflight;
RELEASE SAVEPOINT duplicate_credit_preflight;
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '80000000-0000-0000-0000-000000000008',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"80000000-0000-0000-0000-000000000008","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
SELECT public.create_deposit_request(
  'BTC',
  'Bitcoin',
  0.002,
  7,
  'f3000000-0000-0000-0000-000000000282'
) AS declined_deposit_result;
SELECT id AS complete_declined_request_id
FROM public.deposit_requests
WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000282'
\gset
RESET ROLE;
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);
SELECT public.decline_deposit_request(
  :'complete_declined_request_id',
  'Internal test review: destination details did not match.',
  'f6000000-0000-0000-0000-000000000282'
) AS decline_result;
RESET ROLE;
COMMIT;

DO $assert_decline_without_credit$
DECLARE
  v_request_id uuid;
BEGIN
  SELECT id INTO v_request_id
  FROM public.deposit_requests
  WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000282';
  IF (SELECT status
      FROM public.deposit_requests
      WHERE id = v_request_id) <> 'failed'
     OR (SELECT status
         FROM public.transactions
         WHERE request_kind = 'deposit'
           AND request_id = v_request_id) <> 'failed'
     OR EXISTS (
       SELECT 1
       FROM public.ledger_entries
       WHERE request_kind = 'deposit'
         AND request_id = v_request_id
     )
     OR NOT EXISTS (
       SELECT 1
       FROM public.notifications
       WHERE user_id = '80000000-0000-0000-0000-000000000008'
         AND title = 'Deposit request declined'
         AND message LIKE '%destination details did not match.%'
         AND read_at IS NULL
     ) THEN
    RAISE EXCEPTION
      'Deposit decline did not fail the request and credit nothing';
  END IF;
END;
$assert_decline_without_credit$;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);

DO $assert_inactive_pair_cannot_be_reactivated$
BEGIN
  BEGIN
    PERFORM public.manage_internal_deposit_destination(
      'USDT',
      'Ethereum (ERC20)',
      'forbidden-usdt-erc20-address-12345',
      true
    );
    RAISE EXCEPTION 'USDT/ERC20 destination unexpectedly reactivated';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <>
        'Unsupported asset/network combination or invalid destination.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.manage_internal_deposit_destination(
      'USDC',
      'Solana',
      'forbidden-usdc-solana-address-12345',
      true
    );
    RAISE EXCEPTION 'USDC/Solana destination unexpectedly reactivated';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <>
        'Unsupported asset/network combination or invalid destination.' THEN
        RAISE;
      END IF;
  END;
END;
$assert_inactive_pair_cannot_be_reactivated$;

RESET ROLE;
DO $assert_inactive_pairs_remain_inactive$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.deposit_destinations
    WHERE active
      AND (
        (asset = 'USDT' AND network = 'Ethereum (ERC20)')
        OR (asset = 'USDC' AND network = 'Solana')
      )
  ) THEN
    RAISE EXCEPTION 'An unavailable deposit destination is active';
  END IF;
END;
$assert_inactive_pairs_remain_inactive$;

COMMIT;

SELECT 'Local complete deposit transaction/notification assertions passed.' AS result;
