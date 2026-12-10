BEGIN;

DO $workflow_correction_preflight$
BEGIN
  IF to_regclass('public.transactions') IS NULL
     OR to_regclass('public.notifications') IS NULL
     OR to_regclass('public.deposit_requests') IS NULL
     OR to_regclass('public.deposit_destinations') IS NULL
     OR to_regclass('public.financial_request_events') IS NULL THEN
    RAISE EXCEPTION
      'Apply the existing account activity and deposit workflow migrations first';
  END IF;

  IF to_regprocedure(
       'public.create_deposit_request(text,text,numeric,uuid)'
     ) IS NULL
     OR to_regprocedure(
       'public.submit_withdrawal_request(text,text,text,numeric,uuid)'
     ) IS NULL
     OR to_regprocedure(
       'public.approve_withdrawal_request(uuid,uuid)'
     ) IS NULL
     OR to_regprocedure(
       'public.decline_withdrawal_request(uuid,text,uuid)'
     ) IS NULL THEN
    RAISE EXCEPTION
      'Expected account workflow RPCs were not found';
  END IF;

  IF EXISTS (
    SELECT required.table_name, required.column_name
    FROM (VALUES
      ('transactions', 'request_kind'),
      ('transactions', 'request_id'),
      ('transactions', 'user_id'),
      ('transactions', 'amount'),
      ('transactions', 'currency'),
      ('transactions', 'type'),
      ('transactions', 'status'),
      ('transactions', 'gross_amount'),
      ('transactions', 'fee_amount'),
      ('transactions', 'net_amount'),
      ('notifications', 'user_id'),
      ('notifications', 'title'),
      ('notifications', 'message'),
      ('notifications', 'created_at'),
      ('deposit_requests', 'id'),
      ('deposit_requests', 'idempotency_key'),
      ('deposit_requests', 'user_id'),
      ('deposit_requests', 'asset'),
      ('deposit_requests', 'amount'),
      ('deposit_requests', 'network'),
      ('deposit_requests', 'destination_address'),
      ('deposit_requests', 'fee_amount'),
      ('deposit_requests', 'net_amount'),
      ('deposit_requests', 'request_payload'),
      ('deposit_requests', 'status'),
      ('deposit_requests', 'reviewed_by'),
      ('deposit_requests', 'reviewed_at'),
      ('deposit_requests', 'review_reason'),
      ('deposit_requests', 'updated_at'),
      ('deposit_destinations', 'user_id'),
      ('deposit_destinations', 'asset'),
      ('deposit_destinations', 'network'),
      ('deposit_destinations', 'address'),
      ('deposit_destinations', 'active'),
      ('deposit_destinations', 'updated_at'),
      ('financial_request_events', 'request_kind'),
      ('financial_request_events', 'request_id'),
      ('financial_request_events', 'action_id'),
      ('financial_request_events', 'actor_user_id'),
      ('financial_request_events', 'action'),
      ('financial_request_events', 'details')
    ) AS required(table_name, column_name)
    WHERE NOT EXISTS (
      SELECT 1
      FROM information_schema.columns AS actual
      WHERE actual.table_schema = 'public'
        AND actual.table_name = required.table_name
        AND actual.column_name = required.column_name
    )
  ) THEN
    RAISE EXCEPTION
      'Account workflow correction found an unexpected table shape';
  END IF;
END;
$workflow_correction_preflight$;

GRANT SELECT (request_kind, request_id)
  ON TABLE public.transactions TO authenticated;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS read_at timestamptz;

GRANT SELECT (read_at)
  ON TABLE public.notifications TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_notification_read(
  p_notification_id uuid
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_read_at timestamptz;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_notification_id IS NULL THEN
    RAISE EXCEPTION 'A notification ID is required.';
  END IF;

  UPDATE public.notifications
  SET read_at = COALESCE(read_at, statement_timestamp())
  WHERE id = p_notification_id
    AND user_id = v_actor
  RETURNING read_at INTO v_read_at;

  IF v_read_at IS NULL THEN
    RAISE EXCEPTION 'Notification was not found.';
  END IF;
  RETURN v_read_at;
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_notification_read(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notification_read(uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.notify_internal_deposit_submission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_request public.deposit_requests%ROWTYPE;
BEGIN
  IF NEW.request_kind <> 'deposit'
     OR NEW.action <> 'deposit_requested' THEN
    RETURN NEW;
  END IF;

  SELECT *
  INTO v_request
  FROM public.deposit_requests
  WHERE id = NEW.request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request notification has no matching request.';
  END IF;

  INSERT INTO public.notifications (user_id, title, message)
  VALUES (
    v_request.user_id,
    'Deposit request submitted',
    format(
      'Your %s deposit request for %s %s is processing and is awaiting administrator review.',
      v_request.network,
      to_char(v_request.amount, 'FM999999999999990.00000000'),
      v_request.asset
    )
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS notify_internal_deposit_submission
  ON public.financial_request_events;
CREATE TRIGGER notify_internal_deposit_submission
  AFTER INSERT ON public.financial_request_events
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_internal_deposit_submission();

CREATE OR REPLACE FUNCTION public.notify_internal_deposit_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'completed' THEN
    INSERT INTO public.notifications (user_id, title, message)
    VALUES (
      NEW.user_id,
      'Deposit approved',
      format(
        'Your %s deposit request for %s %s was approved. %s %s was credited to your wallet.',
        COALESCE(NEW.network, 'selected network'),
        to_char(NEW.amount, 'FM999999999999990.00000000'),
        NEW.asset,
        to_char(NEW.net_amount, 'FM999999999999990.00000000'),
        NEW.asset
      )
    );
  ELSIF NEW.status = 'failed' THEN
    INSERT INTO public.notifications (user_id, title, message)
    VALUES (
      NEW.user_id,
      'Deposit request declined',
      format(
        'Your %s deposit request for %s %s was declined: %s',
        COALESCE(NEW.network, 'selected network'),
        to_char(NEW.amount, 'FM999999999999990.00000000'),
        NEW.asset,
        COALESCE(
          NULLIF(btrim(NEW.review_reason), ''),
          'Contact support for details.'
        )
      )
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_deposit_request(
  p_asset text,
  p_network text,
  p_amount numeric,
  p_idempotency_key uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_fee numeric;
  v_net numeric;
  v_payload jsonb;
  v_request public.deposit_requests%ROWTYPE;
  v_address text;
  v_inserted integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'A request ID is required.';
  END IF;
  IF p_asset IS NULL
     OR p_asset NOT IN ('BTC', 'ETH', 'USDT', 'USDC', 'LTC', 'BNB', 'SOL')
     OR p_network IS NULL
     OR length(btrim(p_network)) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Select a supported asset and network.';
  END IF;
  IF p_amount IS NULL
     OR p_amount <= 0
     OR p_amount::text IN ('NaN', 'Infinity', '-Infinity') THEN
    RAISE EXCEPTION 'Enter a valid positive amount.';
  END IF;
  IF p_amount <> round(p_amount, 8) THEN
    RAISE EXCEPTION 'Enter an amount with no more than eight decimal places.';
  END IF;

  v_fee := CASE
    WHEN p_amount = round(p_amount, 2)
      THEN round(p_amount * 0.07, 2)
    ELSE round(p_amount * 0.07, 8)
  END;
  v_net := p_amount - v_fee;
  IF v_fee < 0 OR v_fee >= p_amount OR v_net <= 0 THEN
    RAISE EXCEPTION 'The deposit amount is too small to process.';
  END IF;
  v_payload := jsonb_build_object(
    'asset', p_asset,
    'network', btrim(p_network),
    'amount', p_amount,
    'fee_amount', v_fee,
    'net_amount', v_net
  );

  SELECT *
  INTO v_request
  FROM public.deposit_requests
  WHERE user_id = v_actor
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF FOUND THEN
    IF v_request.request_payload <> v_payload THEN
      RAISE EXCEPTION
        'Request ID was already used with different deposit details.';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.financial_request_events AS event
      WHERE event.action_id = p_idempotency_key
        AND event.request_kind = 'deposit'
        AND event.request_id = v_request.id
        AND event.action = 'deposit_requested'
    ) THEN
      RETURN jsonb_build_object(
        'request_id', v_request.id,
        'status', v_request.status,
        'asset', v_request.asset,
        'network', v_request.network,
        'address', v_request.destination_address,
        'amount', v_request.amount,
        'fee_amount', v_request.fee_amount,
        'net_amount', v_request.net_amount
      );
    END IF;
    RAISE EXCEPTION 'The prior deposit request has no completed result.';
  END IF;

  SELECT destination.address
  INTO v_address
  FROM public.deposit_destinations AS destination
  WHERE destination.asset = p_asset
    AND destination.network = btrim(p_network)
    AND destination.active
    AND (destination.user_id IS NULL OR destination.user_id = v_actor)
  ORDER BY (destination.user_id = v_actor) DESC NULLS LAST,
    destination.updated_at DESC
  LIMIT 1;
  IF v_address IS NULL THEN
    RAISE EXCEPTION 'No internal deposit reference is configured for this asset and network.';
  END IF;
  v_address := left(v_address, length(v_address) - 5) || '*****';

  INSERT INTO public.deposit_requests (
    user_id,
    idempotency_key,
    asset,
    amount,
    network,
    destination_address,
    fee_amount,
    net_amount,
    request_payload
  )
  VALUES (
    v_actor,
    p_idempotency_key,
    p_asset,
    p_amount,
    btrim(p_network),
    v_address,
    v_fee,
    v_net,
    v_payload
  )
  ON CONFLICT (user_id, idempotency_key) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT *
  INTO v_request
  FROM public.deposit_requests
  WHERE user_id = v_actor
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF NOT FOUND OR v_request.request_payload <> v_payload THEN
    RAISE EXCEPTION
      'Request ID was already used with different deposit details.';
  END IF;
  IF v_inserted = 0 THEN
    IF EXISTS (
      SELECT 1
      FROM public.financial_request_events AS event
      WHERE event.action_id = p_idempotency_key
        AND event.request_kind = 'deposit'
        AND event.request_id = v_request.id
        AND event.action = 'deposit_requested'
    ) THEN
      RETURN jsonb_build_object(
        'request_id', v_request.id,
        'status', v_request.status,
        'asset', v_request.asset,
        'network', v_request.network,
        'address', v_request.destination_address,
        'amount', v_request.amount,
        'fee_amount', v_request.fee_amount,
        'net_amount', v_request.net_amount
      );
    END IF;
    RAISE EXCEPTION 'The prior deposit request has no completed result.';
  END IF;

  INSERT INTO public.transactions (
    user_id,
    amount,
    currency,
    type,
    status,
    request_kind,
    request_id,
    gross_amount,
    fee_amount,
    net_amount
  )
  VALUES (
    v_actor,
    v_net,
    p_asset,
    'deposit',
    'pending',
    'deposit',
    v_request.id,
    p_amount,
    v_fee,
    v_net
  );
  INSERT INTO public.financial_request_events (
    action_id,
    request_kind,
    request_id,
    actor_user_id,
    action,
    details
  )
  VALUES (
    p_idempotency_key,
    'deposit',
    v_request.id,
    v_actor,
    'deposit_requested',
    v_payload || jsonb_build_object('address', v_address)
  );

  RETURN jsonb_build_object(
    'request_id', v_request.id,
    'status', 'pending',
    'asset', p_asset,
    'network', btrim(p_network),
    'address', v_address,
    'amount', p_amount,
    'fee_amount', v_fee,
    'net_amount', v_net
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.approve_deposit_request(
  p_request_id uuid,
  p_action_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_request public.deposit_requests%ROWTYPE;
BEGIN
  IF v_actor IS NULL OR
     COALESCE((auth.jwt() -> 'app_metadata' ->> 'admin') = 'true', false) = false THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;
  IF p_request_id IS NULL OR p_action_id IS NULL THEN
    RAISE EXCEPTION 'Request and action IDs are required.';
  END IF;
  SELECT * INTO v_request FROM public.deposit_requests
  WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request was not found.';
  END IF;
  IF v_request.status = 'completed' AND v_request.reviewed_by = v_actor
     AND EXISTS (
       SELECT 1 FROM public.financial_request_events
       WHERE action_id = p_action_id
         AND request_kind = 'deposit'
         AND request_id = p_request_id
         AND actor_user_id = v_actor
         AND action = 'deposit_approved'
     ) THEN
    RETURN jsonb_build_object('request_id', p_request_id, 'status', 'completed');
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.financial_request_events
    WHERE action_id = p_action_id
  ) THEN
    RAISE EXCEPTION 'Action ID was already used.';
  END IF;
  IF v_request.status NOT IN ('pending', 'verified') THEN
    RAISE EXCEPTION 'Only pending deposits can be approved.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.ledger_entries
    WHERE request_kind = 'deposit'
      AND request_id = p_request_id
      AND entry_type = 'deposit_credit'
  ) THEN
    RAISE EXCEPTION 'The deposit already has a credit entry and requires reconciliation.';
  END IF;

  INSERT INTO public.wallet_balances (user_id, asset, balance)
  VALUES (v_request.user_id, v_request.asset, v_request.net_amount)
  ON CONFLICT (user_id, asset)
  DO UPDATE SET
    balance = public.wallet_balances.balance + EXCLUDED.balance,
    updated_at = clock_timestamp();
  INSERT INTO public.ledger_entries (
    user_id, asset, amount, entry_type, request_kind, request_id
  )
  VALUES (
    v_request.user_id, v_request.asset, v_request.net_amount,
    'deposit_credit', 'deposit', p_request_id
  );
  UPDATE public.transactions
  SET status = 'completed',
      amount = v_request.net_amount,
      gross_amount = v_request.amount,
      fee_amount = v_request.fee_amount,
      net_amount = v_request.net_amount
  WHERE request_kind = 'deposit' AND request_id = p_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The deposit transaction record is missing.';
  END IF;
  UPDATE public.deposit_requests
  SET status = 'completed',
      reviewed_by = v_actor,
      reviewed_at = clock_timestamp(),
      updated_at = clock_timestamp()
  WHERE id = p_request_id;
  INSERT INTO public.financial_request_events (
    action_id, request_kind, request_id, actor_user_id, action, details
  )
  VALUES (
    p_action_id, 'deposit', p_request_id, v_actor,
    'deposit_approved', jsonb_build_object(
      'amount', v_request.amount,
      'fee_amount', v_request.fee_amount,
      'net_amount', v_request.net_amount
    )
  );
  RETURN jsonb_build_object(
    'request_id', p_request_id,
    'status', 'completed',
    'amount', v_request.amount,
    'fee_amount', v_request.fee_amount,
    'net_amount', v_request.net_amount,
    'asset', v_request.asset
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.decline_deposit_request(
  p_request_id uuid,
  p_reason text,
  p_action_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_request public.deposit_requests%ROWTYPE;
  v_payload jsonb;
BEGIN
  IF v_actor IS NULL OR
     COALESCE((auth.jwt() -> 'app_metadata' ->> 'admin') = 'true', false) = false THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;
  IF p_request_id IS NULL OR p_action_id IS NULL
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'A decline reason is required.';
  END IF;
  SELECT * INTO v_request FROM public.deposit_requests
  WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request was not found.';
  END IF;
  v_payload := jsonb_build_object('reason', btrim(p_reason));
  IF v_request.status = 'failed'
     AND v_request.reviewed_by = v_actor
     AND v_request.review_reason = btrim(p_reason)
     AND EXISTS (
       SELECT 1 FROM public.financial_request_events
       WHERE action_id = p_action_id
         AND request_kind = 'deposit'
         AND request_id = p_request_id
         AND actor_user_id = v_actor
         AND action = 'deposit_declined'
         AND details = v_payload
     ) THEN
    RETURN jsonb_build_object('request_id', p_request_id, 'status', 'failed');
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.financial_request_events
    WHERE action_id = p_action_id
  ) THEN
    RAISE EXCEPTION 'Action ID was already used.';
  END IF;
  IF v_request.status NOT IN ('pending', 'verified') THEN
    RAISE EXCEPTION 'Only pending deposits can be declined.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.ledger_entries
    WHERE request_kind = 'deposit'
      AND request_id = p_request_id
      AND entry_type = 'deposit_credit'
  ) THEN
    RAISE EXCEPTION 'The deposit already has a credit entry and requires reconciliation.';
  END IF;

  UPDATE public.transactions
  SET status = 'failed',
      gross_amount = v_request.amount,
      fee_amount = v_request.fee_amount,
      net_amount = v_request.net_amount
  WHERE request_kind = 'deposit' AND request_id = p_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The deposit transaction record is missing.';
  END IF;
  UPDATE public.deposit_requests
  SET status = 'failed',
      reviewed_by = v_actor,
      reviewed_at = clock_timestamp(),
      review_reason = btrim(p_reason),
      updated_at = clock_timestamp()
  WHERE id = p_request_id;
  INSERT INTO public.financial_request_events (
    action_id, request_kind, request_id, actor_user_id, action, details
  )
  VALUES (
    p_action_id, 'deposit', p_request_id, v_actor,
    'deposit_declined', v_payload
  );
  RETURN jsonb_build_object('request_id', p_request_id, 'status', 'failed');
END;
$function$;

CREATE OR REPLACE FUNCTION public.submit_withdrawal_request(
  p_asset text,
  p_network text,
  p_destination_address text,
  p_amount numeric,
  p_idempotency_key uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  RAISE EXCEPTION
    'Withdrawal requests are disabled and no financial operation was performed.';
END;
$function$;

CREATE OR REPLACE FUNCTION public.approve_withdrawal_request(
  p_request_id uuid,
  p_action_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  RAISE EXCEPTION
    'Withdrawal requests are disabled and no financial operation was performed.';
END;
$function$;

CREATE OR REPLACE FUNCTION public.decline_withdrawal_request(
  p_request_id uuid,
  p_reason text,
  p_action_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  RAISE EXCEPTION
    'Withdrawal requests are disabled and no financial operation was performed.';
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_withdrawal_request(
  text, text, text, numeric, uuid
) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.approve_withdrawal_request(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.decline_withdrawal_request(
  uuid, text, uuid
) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
