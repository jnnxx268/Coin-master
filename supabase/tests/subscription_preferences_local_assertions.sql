\set ON_ERROR_STOP on

DO $assert_subscription_permissions$
BEGIN
  IF has_table_privilege('authenticated', 'public.user_account_profiles', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.subscription_accounts', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.trading_accounts', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.trading_capital_reserve', 'SELECT')
     OR has_table_privilege('anon', 'public.user_account_profiles', 'SELECT') THEN
    RAISE EXCEPTION 'Subscription tables expose an unexpected direct grant';
  END IF;

  IF NOT has_function_privilege(
       'authenticated',
       'public.get_my_account_profile()',
       'EXECUTE'
     )
     OR has_function_privilege(
       'anon',
       'public.get_my_account_profile()',
       'EXECUTE'
     )
     OR NOT has_function_privilege(
       'authenticated',
       'public.request_subscription_change(text, uuid)',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Subscription RPC grants are not least-privilege';
  END IF;

  IF (
    SELECT count(*)
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'user_account_profiles',
        'subscription_accounts',
        'subscription_requests',
        'trading_accounts',
        'trading_capital_ledger'
      )
      AND cmd = 'SELECT'
      AND roles = ARRAY['authenticated']::name[]
  ) <> 5 THEN
    RAISE EXCEPTION 'Expected owner-scoped SELECT policies for private account tables';
  END IF;
END;
$assert_subscription_permissions$;

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES
  (
    '81000000-0000-0000-0000-000000000001',
    'subscription-user@example.test',
    '{
      "first_name":"Subscription",
      "last_name":"User",
      "username":"subscription_user",
      "date_of_birth":"1990-01-15",
      "country_code":"GB",
      "preferred_language":"English",
      "currency_code":"GBP",
      "selected_plan":"free"
    }'::jsonb
  ),
  (
    '81000000-0000-0000-0000-000000000002',
    'subscription-admin@example.test',
    '{
      "first_name":"Subscription",
      "last_name":"Admin",
      "username":"subscription_admin",
      "date_of_birth":"1985-06-20",
      "country_code":"US",
      "preferred_language":"English",
      "currency_code":"USD",
      "selected_plan":"free"
    }'::jsonb
  );

DO $assert_signup_validation$
BEGIN
  BEGIN
    INSERT INTO auth.users (id, email, raw_user_meta_data)
    VALUES (
      '81000000-0000-0000-0000-000000000003',
      'invalid-country@example.test',
      '{
        "first_name":"Invalid",
        "last_name":"Country",
        "username":"invalid_country",
        "date_of_birth":"1990-01-15",
        "country_code":"",
        "preferred_language":"English",
        "currency_code":"USD"
      }'::jsonb
    );
    RAISE EXCEPTION 'Signup without a chosen country unexpectedly succeeded';
  EXCEPTION
    WHEN check_violation OR raise_exception THEN
      IF EXISTS (
        SELECT 1
        FROM auth.users
        WHERE id = '81000000-0000-0000-0000-000000000003'
      ) THEN
        RAISE EXCEPTION 'Invalid signup data left a partial auth account';
      END IF;
  END;
END;
$assert_signup_validation$;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '81000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"81000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
DO $assert_owner_profile_access$
BEGIN
  IF (SELECT count(*) FROM public.user_account_profiles) <> 1
     OR (SELECT country_code
         FROM public.user_account_profiles
         WHERE user_id = auth.uid()) <> 'GB'
     OR (SELECT count(*) FROM public.trading_accounts) <> 1 THEN
    RAISE EXCEPTION 'Owner-only account profile or trading account access failed';
  END IF;
END;
$assert_owner_profile_access$;
SELECT public.save_account_preferences('CA', 'French', 'CAD');
SELECT public.request_subscription_change(
  'starter',
  '82000000-0000-0000-0000-000000000001'
);
SELECT public.request_subscription_change(
  'starter',
  '82000000-0000-0000-0000-000000000001'
);
DO $assert_regular_user_admin_denial$
BEGIN
  BEGIN
    PERFORM public.get_admin_subscription_requests();
    RAISE EXCEPTION 'A regular user unexpectedly accessed admin subscription requests';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM = 'A regular user unexpectedly accessed admin subscription requests' THEN
        RAISE;
      END IF;
  END;
END;
$assert_regular_user_admin_denial$;
COMMIT;

SELECT request_id AS starter_request_id
FROM public.subscription_requests
WHERE idempotency_key = '82000000-0000-0000-0000-000000000001'
\gset

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '81000000-0000-0000-0000-000000000002',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"81000000-0000-0000-0000-000000000002","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);
SELECT public.fund_trading_capital_reserve(
  1000,
  'Initial subscription reserve',
  '82000000-0000-0000-0000-000000000002'
);
SELECT public.fund_trading_capital_reserve(
  1000,
  'Initial subscription reserve',
  '82000000-0000-0000-0000-000000000002'
);
DO $assert_reserve_action_collision$
BEGIN
  BEGIN
    PERFORM public.fund_trading_capital_reserve(
      1001,
      'Initial subscription reserve',
      '82000000-0000-0000-0000-000000000002'
    );
    RAISE EXCEPTION 'Reserve action ID reuse with a changed amount unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM = 'Reserve action ID reuse with a changed amount unexpectedly succeeded' THEN
        RAISE;
      END IF;
  END;
END;
$assert_reserve_action_collision$;
SELECT public.review_subscription_request(
  :'starter_request_id'::uuid,
  'approve',
  '',
  '82000000-0000-0000-0000-000000000003'
);
SELECT public.review_subscription_request(
  :'starter_request_id'::uuid,
  'approve',
  '',
  '82000000-0000-0000-0000-000000000003'
);
COMMIT;

DO $assert_initial_allocation$
BEGIN
  IF (SELECT balance FROM public.trading_accounts
      WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 20
     OR (SELECT highest_capital_allocation FROM public.trading_accounts
         WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 20
     OR (SELECT balance FROM public.trading_capital_reserve
         WHERE singleton) <> 985
     OR (SELECT count(*) FROM public.trading_capital_ledger
         WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 2
     OR (SELECT current_plan FROM public.subscription_accounts
         WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 'starter' THEN
    RAISE EXCEPTION 'Initial subscription allocation or approval was incorrect';
  END IF;

  IF (SELECT country_code FROM public.user_account_profiles
      WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 'CA'
     OR (SELECT preferred_language FROM public.user_account_profiles
         WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 'French'
     OR (SELECT currency_code FROM public.user_account_profiles
         WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 'CAD' THEN
    RAISE EXCEPTION 'Account preference updates were not persisted';
  END IF;
END;
$assert_initial_allocation$;

UPDATE public.subscription_accounts
SET expires_at = clock_timestamp() - interval '1 second'
WHERE user_id = '81000000-0000-0000-0000-000000000001';

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '81000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"81000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
DO $assert_expired_effective_free$
BEGIN
  IF public.get_my_subscription_status() ->> 'effective_plan' <> 'free' THEN
    RAISE EXCEPTION 'An expired paid plan was not treated as Free';
  END IF;
END;
$assert_expired_effective_free$;
SELECT public.request_subscription_change(
  'starter',
  '82000000-0000-0000-0000-000000000004'
);
COMMIT;

DO $assert_expired_renewal_kind$
BEGIN
  IF (SELECT request_kind FROM public.subscription_requests
      WHERE idempotency_key = '82000000-0000-0000-0000-000000000004') <> 'renewal' THEN
    RAISE EXCEPTION 'Renewing the expired current plan was not classified as renewal';
  END IF;
END;
$assert_expired_renewal_kind$;

SELECT request_id AS renewal_request_id
FROM public.subscription_requests
WHERE idempotency_key = '82000000-0000-0000-0000-000000000004'
\gset

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '81000000-0000-0000-0000-000000000002',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"81000000-0000-0000-0000-000000000002","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);
SELECT public.review_subscription_request(
  :'renewal_request_id'::uuid,
  'approve',
  '',
  '82000000-0000-0000-0000-000000000005'
);
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '81000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"81000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
SELECT public.request_subscription_change(
  'free',
  '82000000-0000-0000-0000-000000000006'
);
COMMIT;

SELECT request_id AS downgrade_request_id
FROM public.subscription_requests
WHERE idempotency_key = '82000000-0000-0000-0000-000000000006'
\gset

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '81000000-0000-0000-0000-000000000002',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"81000000-0000-0000-0000-000000000002","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);
SELECT public.review_subscription_request(
  :'downgrade_request_id'::uuid,
  'approve',
  '',
  '82000000-0000-0000-0000-000000000007'
);
COMMIT;

DO $assert_preserved_capital_and_downgrade$
BEGIN
  IF (SELECT current_plan FROM public.subscription_accounts
      WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 'free'
     OR (SELECT expires_at FROM public.subscription_accounts
         WHERE user_id = '81000000-0000-0000-0000-000000000001') IS NOT NULL
     OR (SELECT balance FROM public.trading_accounts
         WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 20
     OR (SELECT highest_capital_allocation FROM public.trading_accounts
         WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 20
     OR (SELECT count(*) FROM public.trading_capital_ledger
         WHERE user_id = '81000000-0000-0000-0000-000000000001') <> 2
     OR (SELECT balance FROM public.trading_capital_reserve
         WHERE singleton) <> 985 THEN
    RAISE EXCEPTION 'Renewal or downgrade changed capital or allocated it twice';
  END IF;

  IF (
    SELECT count(*)
    FROM public.subscription_action_events
    WHERE action_id IN (
      '82000000-0000-0000-0000-000000000002',
      '82000000-0000-0000-0000-000000000003',
      '82000000-0000-0000-0000-000000000005',
      '82000000-0000-0000-0000-000000000007'
    )
  ) <> 4 THEN
    RAISE EXCEPTION 'Subscription action idempotency ledger was incomplete';
  END IF;
END;
$assert_preserved_capital_and_downgrade$;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '81000000-0000-0000-0000-000000000002',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"81000000-0000-0000-0000-000000000002","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
DO $assert_admin_rpc_rejection$
BEGIN
  BEGIN
    PERFORM public.get_admin_subscription_requests();
    RAISE EXCEPTION 'A non-admin unexpectedly read subscription administration data';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM = 'A non-admin unexpectedly read subscription administration data' THEN
        RAISE;
      END IF;
  END;
END;
$assert_admin_rpc_rejection$;
ROLLBACK;

DO $assert_failed_rpc_side_effects$
BEGIN
  IF (SELECT balance FROM public.trading_capital_reserve WHERE singleton) <> 985
     OR (SELECT count(*) FROM public.trading_capital_reserve_ledger) <> 2
     OR (SELECT count(*) FROM public.subscription_requests
         WHERE user_id = '81000000-0000-0000-0000-000000000001'
           AND status = 'pending') <> 0 THEN
    RAISE EXCEPTION 'Subscription retry or authorization created duplicate/partial records';
  END IF;
END;
$assert_failed_rpc_side_effects$;
