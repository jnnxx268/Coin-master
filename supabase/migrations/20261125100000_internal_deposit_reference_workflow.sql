BEGIN;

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

COMMIT;
