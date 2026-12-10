\set ON_ERROR_STOP on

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
  0.001,
  'f3000000-0000-0000-0000-000000000199'
);
SELECT id AS corrected_deposit_request_id
FROM public.deposit_requests
WHERE idempotency_key = 'f3000000-0000-0000-0000-000000000199'
\gset
SELECT set_config(
  'test.corrected_deposit_request_id',
  :'corrected_deposit_request_id',
  false
);
SELECT public.create_deposit_request(
  'BTC',
  'Bitcoin',
  0.001,
  'f3000000-0000-0000-0000-000000000199'
);

DO $assert_owner_transaction_request_fields$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*)
  INTO v_count
  FROM public.transactions
  WHERE request_kind = 'deposit'
    AND request_id =
      current_setting('test.corrected_deposit_request_id')::uuid;

  IF v_count <> 1 THEN
    RAISE EXCEPTION
      'Authenticated owner could not load request-linked transaction history';
  END IF;
END;
$assert_owner_transaction_request_fields$;

SELECT id AS submission_notification_id
FROM public.notifications
WHERE user_id = '80000000-0000-0000-0000-000000000008'
  AND title = 'Deposit request submitted'
  AND message LIKE '%0.00100000 BTC%'
\gset
SELECT set_config(
  'test.submission_notification_id',
  :'submission_notification_id',
  false
);
DO $assert_one_unread_submission_notification$
BEGIN
  IF (SELECT count(*)
      FROM public.notifications
      WHERE user_id = '80000000-0000-0000-0000-000000000008'
        AND title = 'Deposit request submitted'
        AND message LIKE '%0.00100000 BTC%') <> 1
     OR (SELECT read_at
         FROM public.notifications
         WHERE id = current_setting('test.submission_notification_id')::uuid)
          IS NOT NULL THEN
    RAISE EXCEPTION
      'A new deposit request did not create exactly one unread notification';
  END IF;
END;
$assert_one_unread_submission_notification$;
SELECT public.mark_notification_read(:'submission_notification_id');
DO $assert_notification_read_persisted$
BEGIN
  IF (SELECT read_at
      FROM public.notifications
      WHERE id = current_setting('test.submission_notification_id')::uuid)
       IS NULL THEN
    RAISE EXCEPTION 'Marking a notification read was not persisted';
  END IF;
END;
$assert_notification_read_persisted$;
RESET ROLE;
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '90000000-0000-0000-0000-000000000009',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"90000000-0000-0000-0000-000000000009","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
DO $assert_transaction_history_owner_scope$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*)
  INTO v_count
  FROM public.transactions
  WHERE request_kind = 'deposit'
    AND request_id =
      current_setting('test.corrected_deposit_request_id')::uuid;

  IF v_count <> 0 THEN
    RAISE EXCEPTION 'Transaction history exposed another user''s record';
  END IF;

  BEGIN
    PERFORM public.mark_notification_read(
      current_setting('test.submission_notification_id')::uuid
    );
    RAISE EXCEPTION 'A user marked another account''s notification as read';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Notification was not found.' THEN
        RAISE;
      END IF;
  END;
END;
$assert_transaction_history_owner_scope$;
RESET ROLE;
ROLLBACK;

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
SELECT public.approve_deposit_request(
  current_setting('test.corrected_deposit_request_id')::uuid,
  'f6000000-0000-0000-0000-000000000199'
);
COMMIT;

DO $assert_eight_decimal_deposit_approval$
BEGIN
  IF (SELECT status FROM public.deposit_requests
      WHERE id = current_setting('test.corrected_deposit_request_id')::uuid)
       <> 'completed'
     OR (SELECT gross_amount FROM public.transactions
         WHERE request_kind = 'deposit'
           AND request_id =
             current_setting('test.corrected_deposit_request_id')::uuid)
       <> 0.001
     OR (SELECT fee_amount FROM public.transactions
         WHERE request_kind = 'deposit'
           AND request_id =
             current_setting('test.corrected_deposit_request_id')::uuid)
       <> 0.00007
     OR (SELECT amount FROM public.transactions
         WHERE request_kind = 'deposit'
           AND request_id =
             current_setting('test.corrected_deposit_request_id')::uuid)
       <> 0.00093
     OR NOT EXISTS (
       SELECT 1
       FROM public.notifications
       WHERE user_id = '80000000-0000-0000-0000-000000000008'
         AND title = 'Deposit approved'
         AND message LIKE '%0.00093000 BTC was credited%'
     ) THEN
    RAISE EXCEPTION
      'Eight-decimal deposit approval did not preserve the accounting amounts and notification';
  END IF;
END;
$assert_eight_decimal_deposit_approval$;

DO $assert_withdrawal_workflow_is_disabled$
DECLARE
  v_balance numeric;
  v_requests bigint;
  v_ledger bigint;
BEGIN
  IF has_function_privilege(
       'authenticated',
       'public.submit_withdrawal_request(text,text,text,numeric,uuid)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'authenticated',
       'public.approve_withdrawal_request(uuid,uuid)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'authenticated',
       'public.decline_withdrawal_request(uuid,text,uuid)',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Authenticated users retain withdrawal RPC access';
  END IF;

  SELECT balance INTO v_balance
  FROM public.wallet_balances
  WHERE user_id = '80000000-0000-0000-0000-000000000008'
    AND asset = 'BTC';
  SELECT count(*) INTO v_requests FROM public.withdrawal_requests;
  SELECT count(*) INTO v_ledger FROM public.ledger_entries
  WHERE entry_type IN ('withdrawal_reserved', 'withdrawal_debit', 'withdrawal_release');

  BEGIN
    PERFORM public.submit_withdrawal_request(
      'BTC',
      'Bitcoin',
      'not-used',
      1,
      'f3000000-0000-0000-0000-000000000299'
    );
    RAISE EXCEPTION 'Withdrawal submission unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'Withdrawal requests are disabled%' THEN
        RAISE;
      END IF;
  END;
  BEGIN
    PERFORM public.approve_withdrawal_request(
      'f3000000-0000-0000-0000-000000000299',
      'f6000000-0000-0000-0000-000000000299'
    );
    RAISE EXCEPTION 'Withdrawal approval unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'Withdrawal requests are disabled%' THEN
        RAISE;
      END IF;
  END;
  BEGIN
    PERFORM public.decline_withdrawal_request(
      'f3000000-0000-0000-0000-000000000299',
      'not used',
      'f6000000-0000-0000-0000-000000000298'
    );
    RAISE EXCEPTION 'Withdrawal decline unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'Withdrawal requests are disabled%' THEN
        RAISE;
      END IF;
  END;

  IF (SELECT balance
      FROM public.wallet_balances
      WHERE user_id = '80000000-0000-0000-0000-000000000008'
        AND asset = 'BTC') <> v_balance
     OR (SELECT count(*) FROM public.withdrawal_requests) <> v_requests
     OR (SELECT count(*) FROM public.ledger_entries
         WHERE entry_type IN (
           'withdrawal_reserved',
           'withdrawal_debit',
           'withdrawal_release'
         )) <> v_ledger THEN
    RAISE EXCEPTION
      'A disabled withdrawal operation changed balances or accounting records';
  END IF;
END;
$assert_withdrawal_workflow_is_disabled$;

SELECT 'Local account activity correction assertions passed.' AS result;
