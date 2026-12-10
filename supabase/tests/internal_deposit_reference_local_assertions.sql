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
  'bc1qcoinmaster-internal-reference-12345',
  'CoinMaster',
  true
WHERE NOT EXISTS (
  SELECT 1
  FROM public.deposit_destinations
  WHERE user_id IS NULL
    AND asset = 'BTC'
    AND network = 'Bitcoin'
);

CREATE TEMP TABLE internal_deposit_balance_before AS
SELECT balance
FROM public.wallet_balances
WHERE user_id = '80000000-0000-0000-0000-000000000008'
  AND asset = 'BTC';
GRANT SELECT ON internal_deposit_balance_before TO authenticated;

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
DO $assert_complete_internal_reference$
DECLARE
  v_reference jsonb;
BEGIN
  v_reference := public.get_internal_deposit_reference('BTC', 'Bitcoin');
  IF v_reference ->> 'asset' <> 'BTC'
     OR v_reference ->> 'network' <> 'Bitcoin'
     OR v_reference ->> 'address'
       <> 'bc1qcoinmaster-internal-reference-12345' THEN
    RAISE EXCEPTION
      'The internal deposit reference did not return the configured full address';
  END IF;
END;
$assert_complete_internal_reference$;

SELECT public.create_deposit_request(
  'BTC',
  'Bitcoin',
  321,
  'f3000000-0000-0000-0000-000000000101'
);
SELECT public.create_deposit_request(
  'BTC',
  'Bitcoin',
  321,
  'f3000000-0000-0000-0000-000000000101'
);
RESET ROLE;
DO $assert_internal_request$
DECLARE
  v_request_id uuid;
BEGIN
  SELECT id
  INTO v_request_id
  FROM public.deposit_requests
  WHERE user_id = '80000000-0000-0000-0000-000000000008'
    AND idempotency_key = 'f3000000-0000-0000-0000-000000000101';

  IF v_request_id IS NULL
     OR (SELECT status FROM public.deposit_requests WHERE id = v_request_id)
       <> 'pending'
     OR (SELECT network FROM public.deposit_requests WHERE id = v_request_id)
       <> 'Bitcoin'
     OR (SELECT destination_address
         FROM public.deposit_requests WHERE id = v_request_id)
       <> 'bc1qcoinmaster-internal-reference-12345'
     OR (SELECT count(*) FROM public.transactions
         WHERE request_kind = 'deposit' AND request_id = v_request_id) <> 1
     OR (SELECT count(*) FROM public.financial_request_events
         WHERE request_id = v_request_id
           AND action = 'deposit_requested') <> 1
     OR EXISTS (
       SELECT 1 FROM public.ledger_entries
       WHERE request_kind = 'deposit' AND request_id = v_request_id
     )
     OR (SELECT balance FROM public.wallet_balances
         WHERE user_id = '80000000-0000-0000-0000-000000000008'
           AND asset = 'BTC')
       <> (SELECT balance FROM internal_deposit_balance_before) THEN
    RAISE EXCEPTION
      'The internal request did not preserve network, full address, idempotency, or no-credit-before-approval rules';
  END IF;
END;
$assert_internal_request$;
SELECT id AS internal_deposit_request_id
FROM public.deposit_requests
WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000101'
\gset
SELECT set_config(
  'test.internal_deposit_request_id',
  :'internal_deposit_request_id',
  false
);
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
DO $assert_admin_request_details$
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
    current_setting('test.internal_deposit_request_id')::uuid;
  IF v_request.request_id IS NULL
     OR v_request.network IS NULL
     OR v_request.network <> 'Bitcoin'
     OR v_request.destination_address IS NULL
     OR v_request.destination_address
       <> 'bc1qcoinmaster-internal-reference-12345' THEN
    RAISE EXCEPTION
      'Admin deposit review did not include complete network details: id %, network %, address %',
      v_request.request_id,
      v_request.network,
      v_request.destination_address;
  END IF;
END;
$assert_admin_request_details$;
SELECT public.approve_deposit_request(
  :'internal_deposit_request_id',
  'f6000000-0000-0000-0000-000000000101'
);
COMMIT;

DO $assert_internal_approval_notification$
BEGIN
  IF (SELECT balance FROM public.wallet_balances
      WHERE user_id = '80000000-0000-0000-0000-000000000008'
        AND asset = 'BTC')
       <> (SELECT balance + 298.53 FROM internal_deposit_balance_before)
     OR (SELECT count(*) FROM public.ledger_entries
         WHERE request_kind = 'deposit'
           AND request_id = (
             SELECT id FROM public.deposit_requests
             WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000101'
           )
           AND entry_type = 'deposit_credit'
           AND amount = 298.53) <> 1
     OR NOT EXISTS (
       SELECT 1
       FROM public.notifications
       WHERE user_id = '80000000-0000-0000-0000-000000000008'
         AND title = 'Deposit approved'
         AND message LIKE '%298.53 BTC was credited%'
     ) THEN
    RAISE EXCEPTION
      'Admin approval did not credit once and notify the user';
  END IF;
END;
$assert_internal_approval_notification$;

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
  100,
  'f3000000-0000-0000-0000-000000000102'
);
SELECT id AS declined_internal_deposit_request_id
FROM public.deposit_requests
WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000102'
\gset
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
  :'declined_internal_deposit_request_id',
  'Internal review declined this request.',
  'f6000000-0000-0000-0000-000000000102'
);
COMMIT;

DO $assert_internal_decline_notification$
BEGIN
  IF (SELECT status FROM public.deposit_requests
      WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000102')
       <> 'failed'
     OR EXISTS (
       SELECT 1 FROM public.ledger_entries
       WHERE request_kind = 'deposit'
         AND request_id = (
           SELECT id FROM public.deposit_requests
           WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000102'
         )
     )
     OR NOT EXISTS (
       SELECT 1
       FROM public.notifications
       WHERE user_id = '80000000-0000-0000-0000-000000000008'
         AND title = 'Deposit request declined'
         AND message LIKE '%Internal review declined this request.%'
     ) THEN
    RAISE EXCEPTION
      'Deposit decline did not preserve funds and notify the user with the reason';
  END IF;
END;
$assert_internal_decline_notification$;

SELECT 'Local internal deposit reference assertions passed.' AS result;
