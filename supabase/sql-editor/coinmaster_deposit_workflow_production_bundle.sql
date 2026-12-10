-- CoinMaster deposit workflow SQL Editor bundle.
-- Run only after verifying the SQL Editor project selector is https://vbtzgbtgyeojasorbevk.supabase.co; this script does not connect to a project.
-- Applies migrations 20261125100000 through 20261128100000 atomically and records their history.
-- Migration 20261126100000 deliberately leaves withdrawal RPCs disabled.

BEGIN;

DO $sql_editor_bundle_preflight$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Run this bundle as the Supabase database owner.';
  END IF;
  IF to_regclass('supabase_migrations.schema_migrations') IS NULL THEN
    RAISE EXCEPTION 'Supabase migration history table was not found.';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'supabase_migrations'
        AND table_name = 'schema_migrations'
        AND column_name IN ('version', 'statements', 'name')) <> 3 THEN
    RAISE EXCEPTION 'Unexpected Supabase migration history table shape.';
  END IF;
  IF (SELECT count(*)
      FROM supabase_migrations.schema_migrations
      WHERE version IN ('20261113090000', '20261113110000')) <> 2 THEN
    RAISE EXCEPTION 'Required base financial workflow migrations are missing.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM supabase_migrations.schema_migrations
    WHERE version IN (
      '20261125100000', '20261126100000',
      '20261127100000', '20261128100000'
    )
  ) THEN
    RAISE EXCEPTION 'At least one bundled migration is already recorded; stop and inspect migration history.';
  END IF;
END;
$sql_editor_bundle_preflight$;

-- 20261125100000_internal_deposit_reference_workflow

DO $deposit_reference_preflight$
BEGIN
  IF to_regclass('public.deposit_destinations') IS NULL
     OR to_regclass('public.deposit_requests') IS NULL
     OR to_regclass('public.transactions') IS NULL
     OR to_regclass('public.notifications') IS NULL
     OR to_regclass('public.financial_request_events') IS NULL THEN
    RAISE EXCEPTION
      'Apply the existing internal financial workflow migrations before this migration';
  END IF;

  IF to_regprocedure(
       'public.get_backend_requests(text,text,text,integer,integer)'
     ) IS NULL
     OR to_regprocedure(
       'public.create_deposit_request(text,numeric,uuid)'
     ) IS NULL THEN
    RAISE EXCEPTION
      'Expected internal deposit and admin request RPCs were not found';
  END IF;

  IF EXISTS (
    SELECT required.table_name, required.column_name
    FROM (VALUES
      ('deposit_destinations', 'asset'),
      ('deposit_destinations', 'network'),
      ('deposit_destinations', 'address'),
      ('deposit_destinations', 'active'),
      ('deposit_destinations', 'updated_at'),
      ('deposit_requests', 'user_id'),
      ('deposit_requests', 'idempotency_key'),
      ('deposit_requests', 'request_payload'),
      ('deposit_requests', 'network'),
      ('deposit_requests', 'destination_address'),
      ('deposit_requests', 'fee_amount'),
      ('deposit_requests', 'net_amount'),
      ('deposit_requests', 'review_reason'),
      ('notifications', 'title'),
      ('notifications', 'message'),
      ('financial_request_events', 'action_id'),
      ('financial_request_events', 'request_kind'),
      ('financial_request_events', 'request_id'),
      ('financial_request_events', 'action')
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
      'Internal deposit reference migration found an unexpected table shape';
  END IF;
END;
$deposit_reference_preflight$;

CREATE OR REPLACE FUNCTION public.get_internal_deposit_reference(
  p_asset text,
  p_network text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_address text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_asset IS NULL
     OR p_network IS NULL
     OR NOT (
       (p_asset = 'BTC' AND p_network = 'Bitcoin')
       OR (p_asset = 'ETH' AND p_network = 'Ethereum (ERC20)')
       OR (p_asset = 'USDT' AND p_network = 'TRON (TRC20)')
       OR (p_asset = 'USDC' AND p_network = 'Ethereum (ERC20)')
       OR (p_asset = 'LTC' AND p_network = 'Litecoin')
       OR (p_asset = 'BNB' AND p_network = 'BNB Smart Chain (BEP20)')
       OR (p_asset = 'SOL' AND p_network = 'Solana')
     ) THEN
    RAISE EXCEPTION 'Select a supported asset and network.';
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

  RETURN jsonb_build_object(
    'asset', p_asset,
    'network', btrim(p_network),
    'address', v_address
  );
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
     OR length(btrim(p_network)) NOT BETWEEN 1 AND 80
     OR NOT (
       (p_asset = 'BTC' AND p_network = 'Bitcoin')
       OR (p_asset = 'ETH' AND p_network = 'Ethereum (ERC20)')
       OR (p_asset = 'USDT' AND p_network = 'TRON (TRC20)')
       OR (p_asset = 'USDC' AND p_network = 'Ethereum (ERC20)')
       OR (p_asset = 'LTC' AND p_network = 'Litecoin')
       OR (p_asset = 'BNB' AND p_network = 'BNB Smart Chain (BEP20)')
       OR (p_asset = 'SOL' AND p_network = 'Solana')
     ) THEN
    RAISE EXCEPTION 'Select a supported asset and network.';
  END IF;
  IF p_amount IS NULL
     OR p_amount <= 0
     OR p_amount::text IN ('NaN', 'Infinity', '-Infinity') THEN
    RAISE EXCEPTION 'Enter a valid positive amount.';
  END IF;
  IF p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Enter an amount with no more than two decimal places.';
  END IF;

  v_fee := round(p_amount * 0.07, 2);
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

CREATE OR REPLACE FUNCTION public.get_backend_requests_with_details(
  p_request_kind text DEFAULT 'all',
  p_status text DEFAULT 'all',
  p_search text DEFAULT '',
  p_limit integer DEFAULT 100,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  request_kind text,
  request_id uuid,
  user_id uuid,
  user_name text,
  user_email text,
  asset text,
  amount numeric,
  network text,
  destination_address text,
  fee_amount numeric,
  net_amount numeric,
  status text,
  created_at timestamptz,
  updated_at timestamptz,
  admin_user_id uuid,
  admin_name text,
  admin_email text,
  decision_reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL
     OR COALESCE(
       (auth.jwt() -> 'app_metadata' ->> 'admin') = 'true',
       false
     ) = false THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  RETURN QUERY
  SELECT
    base_request.request_kind,
    base_request.request_id,
    base_request.user_id,
    base_request.user_name,
    base_request.user_email,
    base_request.asset,
    base_request.amount,
    CASE
      WHEN base_request.request_kind = 'deposit' THEN deposit.network
      ELSE base_request.network
    END,
    CASE
      WHEN base_request.request_kind = 'deposit' THEN deposit.destination_address
      ELSE base_request.destination_address
    END,
    base_request.fee_amount,
    base_request.net_amount,
    base_request.status,
    base_request.created_at,
    base_request.updated_at,
    base_request.admin_user_id,
    base_request.admin_name,
    base_request.admin_email,
    base_request.decision_reason
  FROM public.get_backend_requests(
    p_request_kind,
    p_status,
    p_search,
    p_limit,
    p_offset
  ) AS base_request
  LEFT JOIN public.deposit_requests AS deposit
    ON base_request.request_kind = 'deposit'
   AND deposit.id = base_request.request_id
  ORDER BY base_request.created_at DESC, base_request.request_id DESC;
END;
$function$;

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
        to_char(NEW.amount, 'FM999999999999990.00'),
        NEW.asset,
        to_char(NEW.net_amount, 'FM999999999999990.00'),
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
        to_char(NEW.amount, 'FM999999999999990.00'),
        NEW.asset,
        COALESCE(NULLIF(btrim(NEW.review_reason), ''), 'Contact support for details.')
      )
    );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS internal_deposit_decision_notification
  ON public.deposit_requests;
CREATE TRIGGER internal_deposit_decision_notification
  AFTER UPDATE OF status ON public.deposit_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_internal_deposit_decision();

ALTER FUNCTION public.get_internal_deposit_reference(text, text)
  OWNER TO postgres;
ALTER FUNCTION public.create_deposit_request(text, text, numeric, uuid)
  OWNER TO postgres;
ALTER FUNCTION public.get_backend_requests_with_details(
  text,
  text,
  text,
  integer,
  integer
) OWNER TO postgres;
ALTER FUNCTION public.notify_internal_deposit_decision()
  OWNER TO postgres;

REVOKE ALL PRIVILEGES
  ON FUNCTION public.get_internal_deposit_reference(text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE
  ON FUNCTION public.get_internal_deposit_reference(text, text)
  TO authenticated;
REVOKE ALL PRIVILEGES
  ON FUNCTION public.create_deposit_request(text, text, numeric, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE
  ON FUNCTION public.create_deposit_request(text, text, numeric, uuid)
  TO authenticated;
REVOKE ALL PRIVILEGES
  ON FUNCTION public.get_backend_requests_with_details(
    text,
    text,
    text,
    integer,
    integer
  )
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE
  ON FUNCTION public.get_backend_requests_with_details(
    text,
    text,
    text,
    integer,
    integer
  )
  TO authenticated;

-- 20261126100000_correct_account_activity_and_financial_workflows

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

-- 20261127100000_admin_deposit_destination_management

DO $deposit_destination_management_preflight$
BEGIN
  IF to_regclass('public.deposit_destinations') IS NULL
     OR to_regclass(
       'public.deposit_destinations_scope_asset_network_idx'
     ) IS NULL
     OR to_regprocedure(
       'public.get_internal_deposit_reference(text,text)'
     ) IS NULL THEN
    RAISE EXCEPTION
      'Apply the internal deposit reference workflow before destination management';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relname = 'deposit_destinations'
      AND relation.relrowsecurity
  ) THEN
    RAISE EXCEPTION
      'Row-level security must be enabled on deposit_destinations';
  END IF;
END;
$deposit_destination_management_preflight$;

CREATE OR REPLACE FUNCTION public.manage_internal_deposit_destination(
  p_asset text,
  p_network text,
  p_address text,
  p_active boolean
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_destination_id uuid;
BEGIN
  IF v_actor IS NULL
     OR COALESCE(
       (auth.jwt() -> 'app_metadata' ->> 'admin') = 'true',
       false
     ) = false THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  IF p_active IS NULL
     OR p_address IS NULL
     OR length(btrim(p_address)) NOT BETWEEN 8 AND 512
     OR NOT (
       (p_asset = 'BTC' AND p_network = 'Bitcoin')
       OR (p_asset = 'ETH' AND p_network = 'Ethereum (ERC20)')
       OR (p_asset = 'USDT' AND p_network = 'TRON (TRC20)')
       OR (p_asset = 'USDC' AND p_network = 'Ethereum (ERC20)')
       OR (p_asset = 'LTC' AND p_network = 'Litecoin')
       OR (p_asset = 'BNB' AND p_network = 'BNB Smart Chain (BEP20)')
       OR (p_asset = 'SOL' AND p_network = 'Solana')
     ) THEN
    RAISE EXCEPTION
      'Unsupported asset/network combination or invalid destination.';
  END IF;

  INSERT INTO public.deposit_destinations (
    user_id,
    asset,
    network,
    address,
    provider,
    active,
    updated_at
  )
  VALUES (
    NULL,
    p_asset,
    p_network,
    btrim(p_address),
    'CoinMaster internal reference',
    p_active,
    clock_timestamp()
  )
  ON CONFLICT (
    (COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid)),
    asset,
    network
  )
  DO UPDATE SET
    address = EXCLUDED.address,
    provider = EXCLUDED.provider,
    active = EXCLUDED.active,
    updated_at = clock_timestamp()
  RETURNING id INTO v_destination_id;

  RETURN v_destination_id;
END;
$function$;

ALTER FUNCTION public.manage_internal_deposit_destination(
  text,
  text,
  text,
  boolean
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.manage_internal_deposit_destination(
  text,
  text,
  text,
  boolean
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.manage_internal_deposit_destination(
  text,
  text,
  text,
  boolean
) TO authenticated;

REVOKE ALL ON TABLE public.deposit_destinations
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_internal_deposit_reference(
  p_asset text,
  p_network text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_address text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF NOT (
    (p_asset = 'BTC' AND p_network = 'Bitcoin')
    OR (p_asset = 'ETH' AND p_network = 'Ethereum (ERC20)')
    OR (p_asset = 'USDT' AND p_network = 'TRON (TRC20)')
    OR (p_asset = 'USDC' AND p_network = 'Ethereum (ERC20)')
    OR (p_asset = 'LTC' AND p_network = 'Litecoin')
    OR (p_asset = 'BNB' AND p_network = 'BNB Smart Chain (BEP20)')
    OR (p_asset = 'SOL' AND p_network = 'Solana')
  ) THEN
    RAISE EXCEPTION 'Select a supported asset and network.';
  END IF;

  SELECT destination.address
  INTO v_address
  FROM public.deposit_destinations AS destination
  WHERE destination.asset = p_asset
    AND destination.network = p_network
    AND destination.active
    AND (destination.user_id IS NULL OR destination.user_id = v_actor)
  ORDER BY (destination.user_id = v_actor) DESC NULLS LAST,
    destination.updated_at DESC
  LIMIT 1;

  IF v_address IS NULL THEN
    RAISE EXCEPTION
      'No internal deposit reference is configured for this asset and network.';
  END IF;

  RETURN jsonb_build_object(
    'asset', p_asset,
    'network', p_network,
    'address', v_address
  );
END;
$function$;

ALTER FUNCTION public.get_internal_deposit_reference(text, text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_internal_deposit_reference(text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_internal_deposit_reference(text, text)
  TO authenticated;

DO $deposit_destination_management_privileges$
DECLARE
  v_function_oid oid := to_regprocedure(
    'public.manage_internal_deposit_destination(text,text,text,boolean)'
  );
  v_owner name;
BEGIN
  SELECT pg_get_userbyid(procedure.proowner)
  INTO v_owner
  FROM pg_proc AS procedure
  WHERE procedure.oid = v_function_oid;

  IF v_owner IS DISTINCT FROM 'postgres' THEN
    RAISE EXCEPTION
      'Destination management RPC must be owned by postgres';
  END IF;
  IF NOT has_function_privilege(
    'authenticated',
    v_function_oid,
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION
      'Authenticated role must be granted destination management RPC execution';
  END IF;
  IF has_function_privilege('anon', v_function_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_function_oid, 'EXECUTE')
     OR EXISTS (
       SELECT 1
       FROM aclexplode(
         COALESCE(
           (SELECT procedure.proacl
            FROM pg_proc AS procedure
            WHERE procedure.oid = v_function_oid),
           acldefault('f', (SELECT procedure.proowner
                            FROM pg_proc AS procedure
                            WHERE procedure.oid = v_function_oid))
         )
       ) AS permission
       WHERE permission.grantee = 0
         AND permission.privilege_type = 'EXECUTE'
     ) THEN
    RAISE EXCEPTION
      'Destination management RPC has unexpected execute permissions';
  END IF;

  IF has_table_privilege(
       'anon',
       'public.deposit_destinations',
       'INSERT, UPDATE, DELETE, TRUNCATE'
     )
     OR has_table_privilege(
       'authenticated',
       'public.deposit_destinations',
       'INSERT, UPDATE, DELETE, TRUNCATE'
     )
     OR has_table_privilege(
       'service_role',
       'public.deposit_destinations',
       'INSERT, UPDATE, DELETE, TRUNCATE'
     )
     OR EXISTS (
       SELECT 1
       FROM aclexplode(
         COALESCE(
           (SELECT relation.relacl
            FROM pg_class AS relation
            JOIN pg_namespace AS namespace
              ON namespace.oid = relation.relnamespace
            WHERE namespace.nspname = 'public'
              AND relation.relname = 'deposit_destinations'),
           acldefault(
             'r',
             (SELECT relation.relowner
              FROM pg_class AS relation
              JOIN pg_namespace AS namespace
                ON namespace.oid = relation.relnamespace
              WHERE namespace.nspname = 'public'
                AND relation.relname = 'deposit_destinations')
           )
         )
       ) AS permission
       WHERE permission.grantee = 0
         AND permission.privilege_type IN (
           'INSERT',
           'UPDATE',
           'DELETE',
           'TRUNCATE'
         )
     ) THEN
    RAISE EXCEPTION
      'Direct client modifications to deposit_destinations must be revoked';
  END IF;
END;
$deposit_destination_management_privileges$;

-- 20261128100000_complete_deposit_transaction_notification_workflow

DO $deposit_workflow_preflight$
BEGIN
  IF to_regclass('public.deposit_destinations') IS NULL
     OR to_regclass('public.deposit_requests') IS NULL
     OR to_regclass('public.transactions') IS NULL
     OR to_regclass('public.notifications') IS NULL
     OR to_regclass('public.ledger_entries') IS NULL
     OR to_regclass('public.wallet_balances') IS NULL
     OR to_regclass('public.financial_request_events') IS NULL THEN
    RAISE EXCEPTION
      'The existing CoinMaster financial workflow tables are required';
  END IF;

  IF EXISTS (
    SELECT required.table_name, required.column_name
    FROM (VALUES
      ('transactions', 'gross_amount'),
      ('transactions', 'fee_amount'),
      ('transactions', 'net_amount'),
      ('transactions', 'request_kind'),
      ('transactions', 'request_id'),
      ('deposit_requests', 'network'),
      ('deposit_requests', 'destination_address'),
      ('deposit_requests', 'fee_amount'),
      ('deposit_requests', 'request_payload'),
      ('deposit_requests', 'net_amount'),
      ('deposit_requests', 'review_reason')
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
      'Apply the existing internal deposit and accounting migrations first';
  END IF;

  IF to_regclass('public.ledger_request_entry_unique') IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM pg_index
       WHERE indexrelid =
         to_regclass('public.ledger_request_entry_unique')
         AND indisunique
         AND indisvalid
     ) THEN
    RAISE EXCEPTION
      'The unique ledger request-entry index is required to prevent duplicate credits';
  END IF;
END;
$deposit_workflow_preflight$;

ALTER TABLE public.deposit_requests
  ADD COLUMN IF NOT EXISTS fee_percent numeric(9, 4);
UPDATE public.deposit_requests
SET fee_percent = 7
WHERE fee_percent IS NULL;

DO $deposit_fee_percent_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.deposit_requests'::regclass
      AND conname = 'deposit_requests_fee_percent_valid'
  ) THEN
    ALTER TABLE public.deposit_requests
      ADD CONSTRAINT deposit_requests_fee_percent_valid
      CHECK (
        fee_percent IS NULL
        OR (fee_percent >= 0 AND fee_percent < 100)
      );
  END IF;
END;
$deposit_fee_percent_constraint$;

CREATE TABLE IF NOT EXISTS public.deposit_fee_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  fee_percent numeric(9, 4)
    CHECK (
      fee_percent IS NULL
      OR (fee_percent >= 0 AND fee_percent < 100)
    ),
  updated_by uuid REFERENCES auth.users(id),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO public.deposit_fee_settings (singleton, fee_percent)
VALUES (true, NULL)
ON CONFLICT (singleton) DO NOTHING;
ALTER TABLE public.deposit_fee_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.deposit_fee_settings
  FROM PUBLIC, anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.get_backend_requests_with_details(
  text,
  text,
  text,
  integer,
  integer
);
CREATE FUNCTION public.get_backend_requests_with_details(
  p_request_kind text DEFAULT 'all',
  p_status text DEFAULT 'all',
  p_search text DEFAULT '',
  p_limit integer DEFAULT 100,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  request_kind text,
  request_id uuid,
  user_id uuid,
  user_name text,
  user_email text,
  asset text,
  amount numeric,
  network text,
  destination_address text,
  fee_amount numeric,
  fee_percent numeric,
  net_amount numeric,
  status text,
  created_at timestamptz,
  updated_at timestamptz,
  admin_user_id uuid,
  admin_name text,
  admin_email text,
  decision_reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL
     OR COALESCE(
       (auth.jwt() -> 'app_metadata' ->> 'admin') = 'true',
       false
     ) = false THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  RETURN QUERY
  SELECT
    base_request.request_kind,
    base_request.request_id,
    base_request.user_id,
    base_request.user_name,
    base_request.user_email,
    base_request.asset,
    base_request.amount,
    CASE
      WHEN base_request.request_kind = 'deposit' THEN deposit.network
      ELSE base_request.network
    END,
    CASE
      WHEN base_request.request_kind = 'deposit' THEN deposit.destination_address
      ELSE base_request.destination_address
    END,
    base_request.fee_amount,
    deposit.fee_percent,
    base_request.net_amount,
    base_request.status,
    base_request.created_at,
    base_request.updated_at,
    base_request.admin_user_id,
    base_request.admin_name,
    base_request.admin_email,
    base_request.decision_reason
  FROM public.get_backend_requests(
    p_request_kind,
    p_status,
    p_search,
    p_limit,
    p_offset
  ) AS base_request
  LEFT JOIN public.deposit_requests AS deposit
    ON base_request.request_kind = 'deposit'
   AND deposit.id = base_request.request_id
  ORDER BY base_request.created_at DESC, base_request.request_id DESC;
END;
$function$;

ALTER FUNCTION public.get_backend_requests_with_details(
  text,
  text,
  text,
  integer,
  integer
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_backend_requests_with_details(
  text,
  text,
  text,
  integer,
  integer
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_backend_requests_with_details(
  text,
  text,
  text,
  integer,
  integer
) TO authenticated;

UPDATE public.deposit_destinations
SET active = false,
    updated_at = clock_timestamp()
WHERE active
  AND (
    (asset = 'USDT' AND network = 'Ethereum (ERC20)')
    OR (asset = 'USDC' AND network = 'Solana')
  );

DO $deposit_destination_inactive_pair_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.deposit_destinations'::regclass
      AND conname = 'deposit_destinations_no_active_unsupported_pairs'
  ) THEN
    ALTER TABLE public.deposit_destinations
      ADD CONSTRAINT deposit_destinations_no_active_unsupported_pairs
      CHECK (
        NOT (
          active
          AND (
            (asset = 'USDT' AND network = 'Ethereum (ERC20)')
            OR (asset = 'USDC' AND network = 'Solana')
          )
        )
      );
  END IF;
END;
$deposit_destination_inactive_pair_constraint$;

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS transactions_select_own ON public.transactions;
CREATE POLICY transactions_select_own
  ON public.transactions
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS notifications_select_own ON public.notifications;
CREATE POLICY notifications_select_own
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS read_at timestamptz;

GRANT SELECT (
  id,
  user_id,
  type,
  amount,
  currency,
  status,
  created_at,
  gross_amount,
  fee_amount,
  net_amount,
  request_kind,
  request_id
) ON TABLE public.transactions TO authenticated;

GRANT SELECT (
  id,
  user_id,
  network,
  destination_address,
  fee_percent
) ON TABLE public.deposit_requests TO authenticated;

GRANT SELECT (
  id,
  user_id,
  title,
  message,
  created_at,
  read_at
) ON TABLE public.notifications TO authenticated;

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

ALTER FUNCTION public.mark_notification_read(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.mark_notification_read(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mark_notification_read(uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.get_internal_deposit_reference(
  p_asset text,
  p_network text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_address text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_asset IS NULL
     OR p_network IS NULL
     OR NOT (
       (p_asset = 'BTC' AND p_network = 'Bitcoin')
       OR (p_asset = 'ETH' AND p_network = 'Ethereum (ERC20)')
       OR (p_asset = 'USDT' AND p_network = 'TRON (TRC20)')
       OR (p_asset = 'USDC' AND p_network = 'Ethereum (ERC20)')
       OR (p_asset = 'LTC' AND p_network = 'Litecoin')
       OR (p_asset = 'BNB' AND p_network = 'BNB Smart Chain (BEP20)')
       OR (p_asset = 'SOL' AND p_network = 'Solana')
     ) THEN
    RAISE EXCEPTION 'Select a supported asset and network.';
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
    RAISE EXCEPTION
      'No internal deposit reference is configured for this asset and network.';
  END IF;

  RETURN jsonb_build_object(
    'asset', p_asset,
    'network', btrim(p_network),
    'address', v_address
  );
END;
$function$;

ALTER FUNCTION public.get_internal_deposit_reference(text, text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_internal_deposit_reference(text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_internal_deposit_reference(text, text)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.get_deposit_fee_config()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_fee_percent numeric;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT fee_percent
  INTO v_fee_percent
  FROM public.deposit_fee_settings
  WHERE singleton;

  RETURN jsonb_build_object('fee_percent', v_fee_percent);
END;
$function$;

ALTER FUNCTION public.get_deposit_fee_config() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_deposit_fee_config()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_deposit_fee_config()
  TO authenticated;

CREATE OR REPLACE FUNCTION public.set_deposit_fee_config(
  p_fee_percent numeric,
  p_action_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_payload jsonb;
BEGIN
  IF v_actor IS NULL
     OR COALESCE(
       (auth.jwt() -> 'app_metadata' ->> 'admin') = 'true',
       false
     ) = false THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;
  IF p_action_id IS NULL
     OR (p_fee_percent IS NOT NULL AND (
       p_fee_percent::text IN ('NaN', 'Infinity', '-Infinity')
       OR p_fee_percent < 0
       OR p_fee_percent >= 100
       OR p_fee_percent <> round(p_fee_percent, 4)
     )) THEN
    RAISE EXCEPTION 'A valid deposit fee percentage is required.';
  END IF;

  v_payload := jsonb_build_object('fee_percent', p_fee_percent);
  IF EXISTS (
    SELECT 1
    FROM public.financial_request_events
    WHERE action_id = p_action_id
  ) THEN
    IF EXISTS (
      SELECT 1
      FROM public.financial_request_events
      WHERE action_id = p_action_id
        AND request_kind = 'fee_config'
        AND actor_user_id = v_actor
        AND action = 'deposit_fee_configured'
        AND details = v_payload
    ) THEN
      RETURN jsonb_build_object('success', true, 'replayed', true);
    END IF;
    RAISE EXCEPTION 'Action ID was already used.';
  END IF;

  UPDATE public.deposit_fee_settings
  SET fee_percent = p_fee_percent,
      updated_by = v_actor,
      updated_at = clock_timestamp()
  WHERE singleton;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit fee settings are unavailable.';
  END IF;

  INSERT INTO public.financial_request_events (
    action_id,
    request_kind,
    request_id,
    actor_user_id,
    action,
    details
  )
  VALUES (
    p_action_id,
    'fee_config',
    '00000000-0000-0000-0000-000000000001',
    v_actor,
    'deposit_fee_configured',
    v_payload
  );

  RETURN jsonb_build_object('success', true, 'replayed', false);
END;
$function$;

ALTER FUNCTION public.set_deposit_fee_config(numeric, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_deposit_fee_config(numeric, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_deposit_fee_config(numeric, uuid)
  TO authenticated;

DROP FUNCTION IF EXISTS public.create_deposit_request(
  text,
  text,
  numeric,
  uuid
);
DROP FUNCTION IF EXISTS public.create_deposit_request(
  text,
  numeric,
  uuid
);
CREATE OR REPLACE FUNCTION public.create_deposit_request(
  p_asset text,
  p_network text,
  p_amount numeric,
  p_expected_fee_percent numeric,
  p_idempotency_key uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_fee_percent numeric;
  v_precision integer;
  v_fee numeric;
  v_net numeric;
  v_request public.deposit_requests%ROWTYPE;
  v_address text;
  v_payload jsonb;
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
     OR length(btrim(p_network)) NOT BETWEEN 1 AND 80
     OR NOT (
       (p_asset = 'BTC' AND p_network = 'Bitcoin')
       OR (p_asset = 'ETH' AND p_network = 'Ethereum (ERC20)')
       OR (p_asset = 'USDT' AND p_network = 'TRON (TRC20)')
       OR (p_asset = 'USDC' AND p_network = 'Ethereum (ERC20)')
       OR (p_asset = 'LTC' AND p_network = 'Litecoin')
       OR (p_asset = 'BNB' AND p_network = 'BNB Smart Chain (BEP20)')
       OR (p_asset = 'SOL' AND p_network = 'Solana')
     ) THEN
    RAISE EXCEPTION 'Select a supported asset and network.';
  END IF;
  IF p_amount IS NULL
     OR p_amount <= 0
     OR p_amount::text IN ('NaN', 'Infinity', '-Infinity') THEN
    RAISE EXCEPTION 'Enter a valid positive amount.';
  END IF;
  v_precision := CASE
    WHEN p_asset IN ('USDT', 'USDC') THEN 6
    ELSE 8
  END;
  IF p_amount <> round(p_amount, v_precision) THEN
    RAISE EXCEPTION
      'Enter an amount with no more than % decimal places.',
      v_precision;
  END IF;

  SELECT *
  INTO v_request
  FROM public.deposit_requests
  WHERE user_id = v_actor
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF FOUND THEN
    IF v_request.asset <> p_asset
       OR v_request.network <> btrim(p_network)
       OR v_request.amount <> p_amount THEN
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
        'fee_percent', v_request.fee_percent,
        'fee_amount', v_request.fee_amount,
        'net_amount', v_request.net_amount
      );
    END IF;
    RAISE EXCEPTION 'The prior deposit request has no completed result.';
  END IF;

  SELECT fee_percent
  INTO v_fee_percent
  FROM public.deposit_fee_settings
  WHERE singleton
  FOR SHARE;
  IF NOT FOUND OR v_fee_percent IS NULL THEN
    RAISE EXCEPTION 'Deposit fees are not configured.';
  END IF;
  IF p_expected_fee_percent IS NULL
     OR p_expected_fee_percent IS DISTINCT FROM v_fee_percent THEN
    RAISE EXCEPTION
      'The deposit fee configuration changed. Review the fee and try again.';
  END IF;

  v_fee := round(p_amount * v_fee_percent / 100, v_precision);
  v_net := p_amount - v_fee;
  IF v_fee < 0 OR v_fee >= p_amount OR v_net <= 0 THEN
    RAISE EXCEPTION 'The deposit amount is too small to process.';
  END IF;

  v_payload := jsonb_build_object(
    'asset', p_asset,
    'network', btrim(p_network),
    'amount', p_amount,
    'fee_percent', v_fee_percent,
    'fee_amount', v_fee,
    'net_amount', v_net
  );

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
    RAISE EXCEPTION
      'No internal deposit reference is configured for this asset and network.';
  END IF;

  INSERT INTO public.deposit_requests (
    user_id,
    idempotency_key,
    asset,
    amount,
    network,
    destination_address,
    fee_percent,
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
    v_fee_percent,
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
  IF NOT FOUND
     OR v_request.asset <> p_asset
     OR v_request.network <> btrim(p_network)
     OR v_request.amount <> p_amount THEN
    RAISE EXCEPTION 'Request ID was already used with different deposit details.';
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
        'fee_percent', v_request.fee_percent,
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
    'fee_percent', v_fee_percent,
    'fee_amount', v_fee,
    'net_amount', v_net
  );
END;
$function$;

ALTER FUNCTION public.create_deposit_request(
  text,
  text,
  numeric,
  numeric,
  uuid
)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_deposit_request(
  text,
  text,
  numeric,
  numeric,
  uuid
)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_deposit_request(
  text,
  text,
  numeric,
  numeric,
  uuid
)
  TO authenticated;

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
  IF v_actor IS NULL
     OR COALESCE((auth.jwt() -> 'app_metadata' ->> 'admin') = 'true', false) = false THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;
  IF p_request_id IS NULL OR p_action_id IS NULL THEN
    RAISE EXCEPTION 'Request and action IDs are required.';
  END IF;

  SELECT *
  INTO v_request
  FROM public.deposit_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request was not found.';
  END IF;
  IF v_request.status = 'completed'
     AND v_request.reviewed_by = v_actor
     AND EXISTS (
       SELECT 1
       FROM public.financial_request_events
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
    user_id,
    asset,
    amount,
    entry_type,
    request_kind,
    request_id
  )
  VALUES (
    v_request.user_id,
    v_request.asset,
    v_request.net_amount,
    'deposit_credit',
    'deposit',
    p_request_id
  );

  UPDATE public.transactions
  SET status = 'completed',
      amount = v_request.net_amount,
      gross_amount = v_request.amount,
      fee_amount = v_request.fee_amount,
      net_amount = v_request.net_amount
  WHERE request_kind = 'deposit'
    AND request_id = p_request_id;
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
    action_id,
    request_kind,
    request_id,
    actor_user_id,
    action,
    details
  )
  VALUES (
    p_action_id,
    'deposit',
    p_request_id,
    v_actor,
    'deposit_approved',
    jsonb_build_object(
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

ALTER FUNCTION public.approve_deposit_request(uuid, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.approve_deposit_request(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_deposit_request(uuid, uuid)
  TO authenticated;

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
  IF v_actor IS NULL
     OR COALESCE((auth.jwt() -> 'app_metadata' ->> 'admin') = 'true', false) = false THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;
  IF p_request_id IS NULL
     OR p_action_id IS NULL
     OR p_reason IS NULL
     OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'A decline reason is required.';
  END IF;

  SELECT *
  INTO v_request
  FROM public.deposit_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit request was not found.';
  END IF;

  v_payload := jsonb_build_object('reason', btrim(p_reason));
  IF v_request.status = 'failed'
     AND v_request.reviewed_by = v_actor
     AND v_request.review_reason = btrim(p_reason)
     AND EXISTS (
       SELECT 1
       FROM public.financial_request_events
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
    RAISE EXCEPTION 'A declined deposit already has a credit entry.';
  END IF;

  UPDATE public.transactions
  SET status = 'failed',
      gross_amount = v_request.amount,
      fee_amount = v_request.fee_amount,
      net_amount = v_request.net_amount
  WHERE request_kind = 'deposit'
    AND request_id = p_request_id;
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
    action_id,
    request_kind,
    request_id,
    actor_user_id,
    action,
    details
  )
  VALUES (
    p_action_id,
    'deposit',
    p_request_id,
    v_actor,
    'deposit_declined',
    v_payload
  );

  RETURN jsonb_build_object('request_id', p_request_id, 'status', 'failed');
END;
$function$;

ALTER FUNCTION public.decline_deposit_request(uuid, text, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.decline_deposit_request(uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.decline_deposit_request(uuid, text, uuid)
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
    RAISE EXCEPTION
      'Deposit request notification has no matching request.';
  END IF;

  INSERT INTO public.notifications (user_id, title, message)
  VALUES (
    v_request.user_id,
    'Deposit request submitted',
    format(
      'Your %s deposit request for %s %s is processing and awaiting administrator review.',
      v_request.network,
      to_char(v_request.amount, 'FM999999999999990.00000000'),
      v_request.asset
    )
  );
  RETURN NEW;
END;
$function$;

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

ALTER FUNCTION public.notify_internal_deposit_submission()
  OWNER TO postgres;
ALTER FUNCTION public.notify_internal_deposit_decision()
  OWNER TO postgres;

DROP TRIGGER IF EXISTS notify_internal_deposit_submission
  ON public.financial_request_events;
CREATE TRIGGER notify_internal_deposit_submission
  AFTER INSERT ON public.financial_request_events
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_internal_deposit_submission();

DROP TRIGGER IF EXISTS internal_deposit_decision_notification
  ON public.deposit_requests;
CREATE TRIGGER internal_deposit_decision_notification
  AFTER UPDATE OF status ON public.deposit_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_internal_deposit_decision();

INSERT INTO supabase_migrations.schema_migrations (version, statements, name)
VALUES
  ('20261125100000', NULL, 'internal_deposit_reference_workflow'),
  ('20261126100000', NULL, 'correct_account_activity_and_financial_workflows'),
  ('20261127100000', NULL, 'admin_deposit_destination_management'),
  ('20261128100000', NULL, 'complete_deposit_transaction_notification_workflow');

COMMIT;
