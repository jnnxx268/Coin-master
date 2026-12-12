BEGIN;

DO $preflight$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.wallet_balances'::regclass
      AND conname = 'wallet_balances_asset_check'
      AND contype = 'c'
      AND convalidated
      AND pg_get_constraintdef(oid) LIKE '%BTC%'
      AND pg_get_constraintdef(oid) LIKE '%ETH%'
      AND pg_get_constraintdef(oid) LIKE '%USDT%'
      AND pg_get_constraintdef(oid) LIKE '%USDC%'
      AND pg_get_constraintdef(oid) LIKE '%LTC%'
      AND pg_get_constraintdef(oid) LIKE '%BNB%'
      AND pg_get_constraintdef(oid) LIKE '%SOL%'
      AND pg_get_constraintdef(oid) NOT LIKE '%PRY%'
  ) THEN
    RAISE EXCEPTION
      'Expected the validated wallet_balances_asset_check constraint; inspect the target schema before applying this migration';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.user_watchlist_preferences'::regclass
      AND conname = 'user_watchlist_preferences_watchlist_assets_check'
      AND contype = 'c'
      AND convalidated
      AND pg_get_constraintdef(oid) LIKE '%BTC%'
      AND pg_get_constraintdef(oid) LIKE '%ETH%'
      AND pg_get_constraintdef(oid) LIKE '%USDT%'
      AND pg_get_constraintdef(oid) LIKE '%USDC%'
      AND pg_get_constraintdef(oid) LIKE '%LTC%'
      AND pg_get_constraintdef(oid) LIKE '%BNB%'
      AND pg_get_constraintdef(oid) LIKE '%SOL%'
      AND pg_get_constraintdef(oid) NOT LIKE '%PRY%'
  ) THEN
    RAISE EXCEPTION
      'Expected the validated user_watchlist_preferences_watchlist_assets_check constraint; inspect the target schema before applying this migration';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'coinmaster_private.accounting_requests'::regclass
      AND conname = 'accounting_requests_operation_check'
      AND contype = 'c'
      AND convalidated
      AND pg_get_constraintdef(oid) LIKE '%admin_credit%'
      AND pg_get_constraintdef(oid) LIKE '%transfer%'
      AND pg_get_constraintdef(oid) NOT LIKE '%convert%'
  ) THEN
    RAISE EXCEPTION
      'Expected the validated accounting_requests_operation_check constraint; inspect the target schema before applying this migration';
  END IF;
END;
$preflight$;

ALTER TABLE public.wallet_balances
  DROP CONSTRAINT IF EXISTS wallet_balances_asset_check,
  ADD CONSTRAINT wallet_balances_asset_check
  CHECK (asset IN ('BTC', 'ETH', 'USDT', 'USDC', 'LTC', 'BNB', 'SOL', 'PRY'));

ALTER TABLE public.user_watchlist_preferences
  DROP CONSTRAINT IF EXISTS user_watchlist_preferences_watchlist_assets_check,
  ADD CONSTRAINT user_watchlist_preferences_watchlist_assets_check
  CHECK (
    watchlist <@ ARRAY[
      'BTC', 'ETH', 'USDT', 'USDC', 'LTC', 'BNB', 'SOL', 'PRY'
    ]::text[]
  );

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS from_asset text,
  ADD COLUMN IF NOT EXISTS from_amount numeric,
  ADD COLUMN IF NOT EXISTS from_usd_price numeric,
  ADD COLUMN IF NOT EXISTS to_usd_price numeric,
  ADD COLUMN IF NOT EXISTS quote_updated_at timestamptz;

GRANT SELECT (
  from_asset, from_amount, from_usd_price, to_usd_price, quote_updated_at
)
  ON public.transactions TO authenticated;

CREATE TABLE public.pry_config (
  asset text PRIMARY KEY DEFAULT 'PRY' CHECK (asset = 'PRY'),
  current_price numeric(24, 12) NOT NULL CHECK (current_price > 0),
  price_mode text NOT NULL DEFAULT 'Auto'
    CHECK (price_mode IN ('Rise', 'Fall', 'Still', 'Auto')),
  lower_limit numeric(24, 12) NOT NULL CHECK (lower_limit > 0),
  upper_limit numeric(24, 12) NOT NULL CHECK (upper_limit >= lower_limit),
  movement_speed numeric(8, 4) NOT NULL DEFAULT 0.1
    CHECK (movement_speed BETWEEN 0 AND 5),
  volatility numeric(8, 4) NOT NULL DEFAULT 1
    CHECK (volatility BETWEEN 0 AND 100),
  paused boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES auth.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (current_price BETWEEN lower_limit AND upper_limit)
);

CREATE TABLE public.pry_price_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  price numeric(24, 12) NOT NULL CHECK (price > 0),
  price_mode text NOT NULL CHECK (price_mode IN ('Rise', 'Fall', 'Still', 'Auto')),
  source text NOT NULL CHECK (source IN ('engine', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pry_price_history_created_idx
  ON public.pry_price_history (created_at DESC);

CREATE TABLE public.pry_control_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  request_id uuid NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, request_id)
);
CREATE INDEX pry_control_events_created_idx
  ON public.pry_control_events (created_at DESC);

ALTER TABLE public.pry_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pry_price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pry_control_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE
  public.pry_config,
  public.pry_price_history,
  public.pry_control_events
FROM PUBLIC, anon, authenticated, service_role;

CREATE POLICY pry_config_select_authenticated
  ON public.pry_config FOR SELECT TO authenticated USING (true);
CREATE POLICY pry_price_history_select_authenticated
  ON public.pry_price_history FOR SELECT TO authenticated USING (true);
CREATE POLICY pry_control_events_select_admin
  ON public.pry_control_events FOR SELECT TO authenticated
  USING (COALESCE((auth.jwt() -> 'app_metadata' ->> 'admin') = 'true', false));

GRANT SELECT ON public.pry_config, public.pry_price_history
  TO authenticated, service_role;
GRANT SELECT ON public.pry_control_events
  TO authenticated, service_role;

INSERT INTO public.pry_config (
  asset, current_price, lower_limit, upper_limit, price_mode
) VALUES (
  'PRY', 1, 0.5, 2, 'Auto'
) ON CONFLICT (asset) DO NOTHING;
INSERT INTO public.pry_price_history (price, price_mode, source)
SELECT current_price, price_mode, 'admin'
FROM public.pry_config
WHERE asset = 'PRY'
  AND NOT EXISTS (SELECT 1 FROM public.pry_price_history);

INSERT INTO public.wallet_balances (user_id, asset, balance)
SELECT id, 'PRY', 0 FROM auth.users
ON CONFLICT (user_id, asset) DO NOTHING;

CREATE OR REPLACE FUNCTION public.initialize_demo_wallets()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.wallet_balances (user_id, asset, balance)
  VALUES
    (NEW.id, 'BTC', 0),
    (NEW.id, 'ETH', 0),
    (NEW.id, 'USDT', 0),
    (NEW.id, 'USDC', 0),
    (NEW.id, 'LTC', 0),
    (NEW.id, 'BNB', 0),
    (NEW.id, 'SOL', 0),
    (NEW.id, 'PRY', 0)
  ON CONFLICT (user_id, asset) DO NOTHING;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.configure_pry(
  p_current_price numeric,
  p_price_mode text,
  p_lower_limit numeric,
  p_upper_limit numeric,
  p_movement_speed numeric,
  p_volatility numeric,
  p_paused boolean,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_payload jsonb;
  v_prior jsonb;
  v_config public.pry_config%ROWTYPE;
BEGIN
  IF v_actor IS NULL
     OR COALESCE((auth.jwt() -> 'app_metadata' ->> 'admin') = 'true', false) = false THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'A request ID is required.'; END IF;
  IF p_price_mode NOT IN ('Rise', 'Fall', 'Still', 'Auto') THEN
    RAISE EXCEPTION 'Choose a supported PRY price mode.';
  END IF;
  IF p_lower_limit IS NULL OR p_upper_limit IS NULL
     OR p_lower_limit <= 0 OR p_upper_limit < p_lower_limit THEN
    RAISE EXCEPTION 'PRY price limits are invalid.';
  END IF;
  IF p_current_price IS NULL OR p_current_price < p_lower_limit
     OR p_current_price > p_upper_limit THEN
    RAISE EXCEPTION 'PRY price must be within its configured limits.';
  END IF;
  IF p_movement_speed IS NULL OR p_movement_speed NOT BETWEEN 0 AND 5
     OR p_volatility IS NULL OR p_volatility NOT BETWEEN 0 AND 100 THEN
    RAISE EXCEPTION 'PRY movement settings are invalid.';
  END IF;

  v_payload := jsonb_build_object(
    'current_price', p_current_price,
    'price_mode', p_price_mode,
    'lower_limit', p_lower_limit,
    'upper_limit', p_upper_limit,
    'movement_speed', p_movement_speed,
    'volatility', p_volatility,
    'paused', COALESCE(p_paused, false)
  );
  SELECT payload INTO v_prior
  FROM public.pry_control_events
  WHERE actor_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_prior <> v_payload THEN
      RAISE EXCEPTION 'Request ID was reused with different PRY settings.';
    END IF;
    SELECT * INTO v_config FROM public.pry_config WHERE asset = 'PRY';
    RETURN to_jsonb(v_config);
  END IF;

  UPDATE public.pry_config
  SET current_price = p_current_price,
      price_mode = p_price_mode,
      lower_limit = p_lower_limit,
      upper_limit = p_upper_limit,
      movement_speed = p_movement_speed,
      volatility = p_volatility,
      paused = COALESCE(p_paused, false),
      updated_by = v_actor,
      updated_at = clock_timestamp()
  WHERE asset = 'PRY'
  RETURNING * INTO v_config;

  INSERT INTO public.pry_control_events (actor_id, request_id, payload)
  VALUES (v_actor, p_request_id, v_payload);
  INSERT INTO public.pry_price_history (price, price_mode, source)
  VALUES (v_config.current_price, v_config.price_mode, 'admin');
  RETURN to_jsonb(v_config);
END;
$function$;
REVOKE ALL ON FUNCTION public.configure_pry(numeric,text,numeric,numeric,numeric,numeric,boolean,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.configure_pry(numeric,text,numeric,numeric,numeric,numeric,boolean,uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.tick_pry_price(p_random numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_config public.pry_config%ROWTYPE;
  v_direction numeric;
  v_volatility_factor numeric;
  v_change numeric;
  v_next numeric;
BEGIN
  IF p_random IS NULL OR p_random < -1 OR p_random > 1 THEN
    RAISE EXCEPTION 'Invalid PRY engine input.';
  END IF;
  SELECT * INTO v_config FROM public.pry_config WHERE asset = 'PRY' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRY is not configured.'; END IF;
  IF v_config.paused THEN RETURN to_jsonb(v_config); END IF;

  v_direction := CASE v_config.price_mode
    WHEN 'Rise' THEN 1
    WHEN 'Fall' THEN -1
    WHEN 'Still' THEN 0
    ELSE sign(p_random)
  END;
  v_volatility_factor := 1 + ((abs(p_random) * 2 - 1) * v_config.volatility / 100);
  v_change := v_direction * v_config.movement_speed * v_volatility_factor / 100;
  v_next := GREATEST(
    v_config.lower_limit,
    LEAST(v_config.upper_limit, v_config.current_price * (1 + v_change))
  );

  UPDATE public.pry_config
  SET current_price = v_next,
      updated_at = clock_timestamp()
  WHERE asset = 'PRY'
  RETURNING * INTO v_config;
  INSERT INTO public.pry_price_history (price, price_mode, source)
  VALUES (v_config.current_price, v_config.price_mode, 'engine');
  RETURN to_jsonb(v_config);
END;
$function$;
REVOKE ALL ON FUNCTION public.tick_pry_price(numeric)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tick_pry_price(numeric) TO service_role;

ALTER TABLE coinmaster_private.accounting_requests
  DROP CONSTRAINT IF EXISTS accounting_requests_operation_check,
  ADD CONSTRAINT accounting_requests_operation_check
  CHECK (operation IN ('admin_credit', 'transfer', 'convert'));

CREATE OR REPLACE FUNCTION public.get_internal_conversion_result(
  p_user_id uuid,
  p_from_asset text,
  p_to_asset text,
  p_amount numeric,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_operation text;
  v_payload jsonb;
  v_response jsonb;
BEGIN
  IF p_user_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'A user and conversion request ID are required.';
  END IF;
  SELECT operation, payload, response
    INTO v_operation, v_payload, v_response
  FROM coinmaster_private.accounting_requests
  WHERE actor_id = p_user_id AND request_id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;
  IF v_operation <> 'convert'
     OR v_payload <> jsonb_build_object(
       'from_asset', p_from_asset,
       'to_asset', p_to_asset,
       'amount', p_amount
     ) THEN
    RAISE EXCEPTION 'Request ID was already used with a different operation or amount.';
  END IF;
  IF v_response IS NULL THEN
    RAISE EXCEPTION 'The prior conversion has no completed result.';
  END IF;
  RETURN jsonb_build_object('found', true, 'response', v_response);
END;
$function$;
ALTER FUNCTION public.get_internal_conversion_result(uuid, text, text, numeric, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_internal_conversion_result(uuid, text, text, numeric, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_internal_conversion_result(uuid, text, text, numeric, uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.convert_internal_assets(
  p_user_id uuid,
  p_from_asset text,
  p_to_asset text,
  p_amount numeric,
  p_from_usd_price numeric,
  p_to_usd_price numeric,
  p_pry_price numeric,
  p_pry_price_updated_at timestamptz,
  p_quote_updated_at timestamptz,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_supported text[] := ARRAY['BTC','ETH','USDT','USDC','LTC','BNB','SOL','PRY'];
  v_now timestamptz := clock_timestamp();
  v_from_price numeric;
  v_to_price numeric;
  v_pry_price numeric;
  v_pry_updated_at timestamptz;
  v_fee_rate numeric := 0.0025;
  v_gross_amount numeric(30, 12);
  v_fee_amount numeric(30, 12);
  v_net_amount numeric(30, 12);
  v_balance numeric;
  v_payload jsonb;
  v_previous_operation text;
  v_previous_payload jsonb;
  v_response jsonb;
  v_inserted integer;
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'A user account is required.'; END IF;
  IF p_from_asset IS NULL OR p_to_asset IS NULL
     OR NOT (p_from_asset = ANY(v_supported))
     OR NOT (p_to_asset = ANY(v_supported))
     OR p_from_asset = p_to_asset THEN
    RAISE EXCEPTION 'Choose two different supported assets.';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0
     OR p_amount::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'Enter a valid positive amount.';
  END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'A request ID is required.'; END IF;
  v_payload := jsonb_build_object(
    'from_asset', p_from_asset,
    'to_asset', p_to_asset,
    'amount', p_amount
  );
  INSERT INTO coinmaster_private.accounting_requests
    (actor_id, request_id, operation, payload)
  VALUES (p_user_id, p_request_id, 'convert', v_payload)
  ON CONFLICT (actor_id, request_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    SELECT operation, payload, response
      INTO v_previous_operation, v_previous_payload, v_response
    FROM coinmaster_private.accounting_requests
    WHERE actor_id = p_user_id AND request_id = p_request_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Could not resolve the prior conversion.'; END IF;
    IF v_previous_operation <> 'convert' OR v_previous_payload <> v_payload THEN
      RAISE EXCEPTION 'Request ID was already used with a different operation or amount.';
    END IF;
    IF v_response IS NULL THEN RAISE EXCEPTION 'The prior conversion has no result.'; END IF;
    RETURN v_response;
  END IF;

  IF p_quote_updated_at IS NULL
     OR p_quote_updated_at > v_now
     OR v_now - p_quote_updated_at > interval '5 minutes' THEN
    RAISE EXCEPTION 'Conversion quote expired. Refresh the quote and confirm again.';
  END IF;

  IF p_from_asset = 'PRY' OR p_to_asset = 'PRY' THEN
    SELECT current_price, updated_at
      INTO v_pry_price, v_pry_updated_at
    FROM public.pry_config
    WHERE asset = 'PRY'
    FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PRY is not configured.'; END IF;
    IF p_pry_price IS NULL
       OR p_pry_price IS DISTINCT FROM v_pry_price
       OR p_pry_price_updated_at IS NULL
       OR p_pry_price_updated_at IS DISTINCT FROM v_pry_updated_at THEN
      RAISE EXCEPTION 'The PRY price changed. Refresh and confirm the conversion again.';
    END IF;
  END IF;

  IF p_from_asset = 'PRY' THEN
    v_from_price := v_pry_price;
  ELSE
    v_from_price := p_from_usd_price;
  END IF;
  IF p_to_asset = 'PRY' THEN
    v_to_price := v_pry_price;
  ELSE
    v_to_price := p_to_usd_price;
  END IF;
  IF v_from_price IS NULL OR v_to_price IS NULL
     OR v_from_price <= 0 OR v_to_price <= 0 THEN
    RAISE EXCEPTION 'A current conversion price is unavailable.';
  END IF;

  INSERT INTO public.wallet_balances (user_id, asset, balance)
  VALUES (p_user_id, p_to_asset, 0)
  ON CONFLICT (user_id, asset) DO NOTHING;
  PERFORM balance
  FROM public.wallet_balances
  WHERE user_id = p_user_id
    AND asset IN (p_from_asset, p_to_asset)
  ORDER BY asset
  FOR UPDATE;
  SELECT balance INTO v_balance
  FROM public.wallet_balances
  WHERE user_id = p_user_id AND asset = p_from_asset;
  IF v_balance IS NULL OR v_balance < p_amount THEN
    RAISE EXCEPTION 'Insufficient balance.';
  END IF;

  v_gross_amount := p_amount * v_from_price / v_to_price;
  v_fee_amount := v_gross_amount * v_fee_rate;
  v_net_amount := v_gross_amount - v_fee_amount;
  IF v_net_amount <= 0 THEN RAISE EXCEPTION 'Conversion amount is below supported precision.'; END IF;

  UPDATE public.wallet_balances
  SET balance = balance - p_amount, updated_at = v_now
  WHERE user_id = p_user_id AND asset = p_from_asset;
  UPDATE public.wallet_balances
  SET balance = balance + v_net_amount, updated_at = v_now
  WHERE user_id = p_user_id AND asset = p_to_asset;

  INSERT INTO public.ledger_entries (user_id, asset, amount, entry_type)
  VALUES
    (p_user_id, p_from_asset, p_amount, 'conversion_sent'),
    (p_user_id, p_to_asset, v_net_amount, 'conversion_received');

  INSERT INTO public.transactions (
    user_id, amount, currency, type, status,
    gross_amount, fee_amount, net_amount,
    request_kind, request_id,
    from_asset, from_amount, from_usd_price, to_usd_price, quote_updated_at
  ) VALUES (
    p_user_id, v_net_amount, p_to_asset, 'conversion', 'completed',
    v_gross_amount, v_fee_amount, v_net_amount,
    'conversion', p_request_id,
    p_from_asset, p_amount, v_from_price, v_to_price, p_quote_updated_at
  );

  INSERT INTO public.notifications (user_id, title, message)
  VALUES (
    p_user_id,
    'Conversion completed',
    p_amount::text || ' ' || p_from_asset || ' converted to ' ||
      v_net_amount::text || ' ' || p_to_asset || '.'
  );

  v_response := jsonb_build_object(
    'success', true,
    'request_id', p_request_id,
    'from_asset', p_from_asset,
    'from_amount', p_amount,
    'to_asset', p_to_asset,
    'gross_amount', v_gross_amount,
    'fee_amount', v_fee_amount,
    'net_amount', v_net_amount,
    'fee_rate', v_fee_rate,
    'quote_updated_at', p_quote_updated_at
  );
  UPDATE coinmaster_private.accounting_requests
  SET response = v_response, completed_at = clock_timestamp()
  WHERE actor_id = p_user_id AND request_id = p_request_id;
  RETURN v_response;
END;
$function$;
REVOKE ALL ON FUNCTION public.convert_internal_assets(uuid,text,text,numeric,numeric,numeric,numeric,timestamptz,timestamptz,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.convert_internal_assets(uuid,text,text,numeric,numeric,numeric,numeric,timestamptz,timestamptz,uuid)
  TO service_role;

COMMIT;
