BEGIN;

CREATE TABLE public.portfolio_cost_basis (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  asset text NOT NULL CHECK (
    asset IN ('BTC', 'ETH', 'USDT', 'USDC', 'LTC', 'BNB', 'SOL', 'PRY')
  ),
  quantity numeric NOT NULL CHECK (quantity >= 0),
  cost_basis_usd numeric NOT NULL CHECK (cost_basis_usd >= 0),
  basis_known boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, asset)
);

CREATE TABLE public.portfolio_realized_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  from_asset text NOT NULL,
  to_asset text NOT NULL,
  from_amount numeric NOT NULL CHECK (from_amount > 0),
  proceeds_usd numeric NOT NULL,
  fee_usd numeric NOT NULL CHECK (fee_usd >= 0),
  cost_basis_usd numeric,
  realized_pnl_usd numeric,
  basis_known boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, request_id)
);
CREATE INDEX portfolio_realized_events_user_created_idx
  ON public.portfolio_realized_events (user_id, created_at DESC);

CREATE TABLE public.portfolio_value_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  snapshot_date date NOT NULL,
  snapshot_at timestamptz NOT NULL DEFAULT now(),
  total_value_usd numeric,
  cost_basis_usd numeric,
  unrealized_pnl_usd numeric,
  realized_pnl_usd numeric,
  pricing_complete boolean NOT NULL,
  basis_complete boolean NOT NULL,
  asset_values jsonb NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (user_id, snapshot_date)
);
CREATE INDEX portfolio_value_snapshots_user_date_idx
  ON public.portfolio_value_snapshots (user_id, snapshot_date DESC);

ALTER TABLE public.portfolio_cost_basis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_realized_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portfolio_value_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE
  public.portfolio_cost_basis,
  public.portfolio_realized_events,
  public.portfolio_value_snapshots
FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE
  public.portfolio_cost_basis,
  public.portfolio_realized_events,
  public.portfolio_value_snapshots
TO authenticated, service_role;

CREATE POLICY portfolio_cost_basis_select_own
  ON public.portfolio_cost_basis FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY portfolio_realized_events_select_own
  ON public.portfolio_realized_events FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY portfolio_value_snapshots_select_own
  ON public.portfolio_value_snapshots FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.set_portfolio_asset_basis(
  p_asset text,
  p_quantity numeric,
  p_cost_basis_usd numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_balance numeric;
  v_basis public.portfolio_cost_basis%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF p_asset IS NULL
     OR p_asset NOT IN ('BTC', 'ETH', 'USDT', 'USDC', 'LTC', 'BNB', 'SOL', 'PRY') THEN
    RAISE EXCEPTION 'Unsupported asset.';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 0
     OR p_quantity::text IN ('NaN', 'Infinity', '-Infinity')
     OR p_cost_basis_usd IS NULL OR p_cost_basis_usd < 0
     OR p_cost_basis_usd::text IN ('NaN', 'Infinity', '-Infinity') THEN
    RAISE EXCEPTION 'Enter a valid non-negative quantity and USD cost basis.';
  END IF;

  SELECT balance INTO v_balance
  FROM public.wallet_balances
  WHERE user_id = v_user_id AND asset = p_asset
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Wallet asset was not found.'; END IF;
  IF p_quantity IS DISTINCT FROM v_balance THEN
    RAISE EXCEPTION 'Holdings changed. Refresh the portfolio and try again.';
  END IF;

  INSERT INTO public.portfolio_cost_basis (
    user_id, asset, quantity, cost_basis_usd, basis_known, updated_at
  ) VALUES (
    v_user_id, p_asset, p_quantity, p_cost_basis_usd, true, clock_timestamp()
  )
  ON CONFLICT (user_id, asset) DO UPDATE
  SET quantity = EXCLUDED.quantity,
      cost_basis_usd = EXCLUDED.cost_basis_usd,
      basis_known = true,
      updated_at = EXCLUDED.updated_at
  RETURNING * INTO v_basis;

  RETURN jsonb_build_object(
    'asset', v_basis.asset,
    'quantity', v_basis.quantity,
    'cost_basis_usd', v_basis.cost_basis_usd,
    'updated_at', v_basis.updated_at
  );
END;
$function$;
ALTER FUNCTION public.set_portfolio_asset_basis(text, numeric, numeric)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_portfolio_asset_basis(text, numeric, numeric)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_portfolio_asset_basis(text, numeric, numeric)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.record_conversion_portfolio_accounting()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_source_after numeric;
  v_destination_after numeric;
  v_source_before numeric;
  v_destination_before numeric;
  v_source_basis public.portfolio_cost_basis%ROWTYPE;
  v_destination_basis public.portfolio_cost_basis%ROWTYPE;
  v_basis_used numeric;
  v_fee_usd numeric;
  v_proceeds_usd numeric;
  v_realized_pnl numeric;
  v_basis_known boolean := false;
BEGIN
  IF NEW.type <> 'conversion'
     OR NEW.from_asset IS NULL
     OR NEW.from_amount IS NULL
     OR NEW.from_usd_price IS NULL
     OR NEW.to_usd_price IS NULL
     OR NEW.request_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT balance INTO v_source_after
  FROM public.wallet_balances
  WHERE user_id = NEW.user_id AND asset = NEW.from_asset
  FOR UPDATE;
  SELECT balance INTO v_destination_after
  FROM public.wallet_balances
  WHERE user_id = NEW.user_id AND asset = NEW.currency
  FOR UPDATE;
  IF v_source_after IS NULL OR v_destination_after IS NULL THEN
    RAISE EXCEPTION 'Conversion wallet balances could not be resolved.';
  END IF;
  v_source_before := v_source_after + NEW.from_amount;
  v_destination_before := v_destination_after - NEW.net_amount;
  IF v_source_before <= 0 OR v_destination_before < 0 THEN
    RAISE EXCEPTION 'Conversion balance history is inconsistent.';
  END IF;

  SELECT * INTO v_source_basis
  FROM public.portfolio_cost_basis
  WHERE user_id = NEW.user_id AND asset = NEW.from_asset
  FOR UPDATE;
  IF FOUND AND v_source_basis.basis_known
     AND v_source_basis.quantity = v_source_before THEN
    v_basis_used :=
      v_source_basis.cost_basis_usd * NEW.from_amount / v_source_before;
    v_basis_known := true;
    UPDATE public.portfolio_cost_basis
    SET quantity = v_source_after,
        cost_basis_usd = GREATEST(0, v_source_basis.cost_basis_usd - v_basis_used),
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id AND asset = NEW.from_asset;
  ELSIF FOUND THEN
    UPDATE public.portfolio_cost_basis
    SET quantity = v_source_after,
        basis_known = false,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id AND asset = NEW.from_asset;
  END IF;

  v_fee_usd := COALESCE(NEW.fee_amount, 0) * NEW.to_usd_price;
  v_proceeds_usd := NEW.from_amount * NEW.from_usd_price - v_fee_usd;
  IF v_basis_known THEN
    v_realized_pnl := v_proceeds_usd - v_basis_used;
  END IF;

  SELECT * INTO v_destination_basis
  FROM public.portfolio_cost_basis
  WHERE user_id = NEW.user_id AND asset = NEW.currency
  FOR UPDATE;
  IF v_destination_before = 0 THEN
    INSERT INTO public.portfolio_cost_basis (
      user_id, asset, quantity, cost_basis_usd, basis_known, updated_at
    ) VALUES (
      NEW.user_id,
      NEW.currency,
      NEW.net_amount,
      NEW.net_amount * NEW.to_usd_price,
      true,
      clock_timestamp()
    )
    ON CONFLICT (user_id, asset) DO UPDATE
    SET quantity = EXCLUDED.quantity,
        cost_basis_usd = EXCLUDED.cost_basis_usd,
        basis_known = true,
        updated_at = EXCLUDED.updated_at;
  ELSIF FOUND AND v_destination_basis.basis_known
        AND v_destination_basis.quantity = v_destination_before THEN
    UPDATE public.portfolio_cost_basis
    SET quantity = v_destination_after,
        cost_basis_usd =
          v_destination_basis.cost_basis_usd +
          NEW.net_amount * NEW.to_usd_price,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id AND asset = NEW.currency;
  ELSIF FOUND THEN
    UPDATE public.portfolio_cost_basis
    SET quantity = v_destination_after,
        basis_known = false,
        updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id AND asset = NEW.currency;
  END IF;

  INSERT INTO public.portfolio_realized_events (
    user_id, request_id, from_asset, to_asset, from_amount,
    proceeds_usd, fee_usd, cost_basis_usd, realized_pnl_usd, basis_known
  ) VALUES (
    NEW.user_id,
    NEW.request_id,
    NEW.from_asset,
    NEW.currency,
    NEW.from_amount,
    v_proceeds_usd,
    v_fee_usd,
    CASE WHEN v_basis_known THEN v_basis_used ELSE NULL END,
    v_realized_pnl,
    v_basis_known
  );
  RETURN NEW;
END;
$function$;
ALTER FUNCTION public.record_conversion_portfolio_accounting()
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.record_conversion_portfolio_accounting()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER transactions_record_conversion_portfolio_accounting
  AFTER INSERT ON public.transactions
  FOR EACH ROW
  WHEN (NEW.type = 'conversion')
  EXECUTE FUNCTION public.record_conversion_portfolio_accounting();

CREATE OR REPLACE FUNCTION public.get_portfolio_accounting(
  p_user_id uuid,
  p_prices jsonb,
  p_capture_snapshot boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_holding record;
  v_price numeric;
  v_value numeric;
  v_basis_known boolean;
  v_holdings jsonb := '[]'::jsonb;
  v_total_value numeric := 0;
  v_total_basis numeric := 0;
  v_pricing_complete boolean := true;
  v_basis_complete boolean := true;
  v_realized numeric := 0;
  v_realized_complete boolean := true;
  v_history jsonb := '[]'::jsonb;
  v_now timestamptz := clock_timestamp();
  v_snapshot_date date;
BEGIN
  IF p_user_id IS NULL OR jsonb_typeof(p_prices) <> 'object' THEN
    RAISE EXCEPTION 'A user and USD price map are required.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_each(p_prices) AS entry(asset, price)
    WHERE entry.asset NOT IN ('BTC', 'ETH', 'USDT', 'USDC', 'LTC', 'BNB', 'SOL', 'PRY')
       OR jsonb_typeof(entry.price) <> 'number'
       OR (entry.price #>> '{}')::numeric <= 0
  ) THEN
    RAISE EXCEPTION 'The USD price map contains an invalid asset or price.';
  END IF;

  FOR v_holding IN
    SELECT
      wallet.asset,
      wallet.balance,
      basis.quantity AS basis_quantity,
      basis.cost_basis_usd,
      basis.basis_known
    FROM public.wallet_balances AS wallet
    LEFT JOIN public.portfolio_cost_basis AS basis
      ON basis.user_id = wallet.user_id AND basis.asset = wallet.asset
    WHERE wallet.user_id = p_user_id
    ORDER BY wallet.asset
  LOOP
    v_price := NULL;
    v_value := NULL;
    IF p_prices ? v_holding.asset THEN
      v_price := (p_prices ->> v_holding.asset)::numeric;
      v_value := v_holding.balance * v_price;
      v_total_value := v_total_value + v_value;
    ELSIF v_holding.balance > 0 THEN
      v_pricing_complete := false;
    END IF;

    v_basis_known := v_holding.balance = 0 OR (
      COALESCE(v_holding.basis_known, false)
      AND v_holding.basis_quantity = v_holding.balance
    );
    IF NOT v_basis_known AND v_holding.balance > 0 THEN
      v_basis_complete := false;
    ELSIF v_holding.balance > 0 THEN
      v_total_basis := v_total_basis + v_holding.cost_basis_usd;
    END IF;

    v_holdings := v_holdings || jsonb_build_array(jsonb_build_object(
      'asset', v_holding.asset,
      'quantity', v_holding.balance,
      'price_usd', v_price,
      'value_usd', v_value,
      'cost_basis_usd', CASE
        WHEN v_basis_known THEN COALESCE(v_holding.cost_basis_usd, 0)
        ELSE NULL
      END,
      'basis_known', v_basis_known,
      'unrealized_pnl_usd', CASE
        WHEN v_basis_known AND v_value IS NOT NULL
          THEN v_value - COALESCE(v_holding.cost_basis_usd, 0)
        ELSE NULL
      END
    ));
  END LOOP;

  SELECT
    COALESCE(sum(event.realized_pnl_usd), 0),
    COALESCE(bool_or(NOT event.basis_known), false)
  INTO v_realized, v_realized_complete
  FROM public.portfolio_realized_events AS event
  WHERE event.user_id = p_user_id;

  IF p_capture_snapshot AND v_pricing_complete THEN
    v_snapshot_date := (v_now AT TIME ZONE 'UTC')::date;
    INSERT INTO public.portfolio_value_snapshots (
      user_id, snapshot_date, snapshot_at, total_value_usd,
      cost_basis_usd, unrealized_pnl_usd, realized_pnl_usd,
      pricing_complete, basis_complete, asset_values
    ) VALUES (
      p_user_id,
      v_snapshot_date,
      v_now,
      v_total_value,
      CASE WHEN v_pricing_complete AND v_basis_complete
        THEN v_total_basis ELSE NULL END,
      CASE WHEN v_pricing_complete AND v_basis_complete
        THEN v_total_value - v_total_basis ELSE NULL END,
      CASE WHEN v_realized_complete THEN v_realized ELSE NULL END,
      true,
      v_basis_complete,
      v_holdings
    )
    ON CONFLICT (user_id, snapshot_date) DO UPDATE
    SET snapshot_at = EXCLUDED.snapshot_at,
        total_value_usd = EXCLUDED.total_value_usd,
        cost_basis_usd = EXCLUDED.cost_basis_usd,
        unrealized_pnl_usd = EXCLUDED.unrealized_pnl_usd,
        realized_pnl_usd = EXCLUDED.realized_pnl_usd,
        pricing_complete = EXCLUDED.pricing_complete,
        basis_complete = EXCLUDED.basis_complete,
        asset_values = EXCLUDED.asset_values
    WHERE public.portfolio_value_snapshots.snapshot_at <
      v_now - interval '23 hours';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'snapshot_at', history.snapshot_at,
        'total_value_usd', history.total_value_usd,
        'cost_basis_usd', history.cost_basis_usd,
        'unrealized_pnl_usd', history.unrealized_pnl_usd,
        'realized_pnl_usd', history.realized_pnl_usd,
        'pricing_complete', history.pricing_complete,
        'basis_complete', history.basis_complete
      ) ORDER BY history.snapshot_at
    ),
    '[]'::jsonb
  )
  INTO v_history
  FROM (
    SELECT snapshot_at, total_value_usd, cost_basis_usd,
           unrealized_pnl_usd, realized_pnl_usd,
           pricing_complete, basis_complete
    FROM public.portfolio_value_snapshots
    WHERE user_id = p_user_id
    ORDER BY snapshot_at DESC
    LIMIT 90
  ) AS history;

  RETURN jsonb_build_object(
    'holdings', v_holdings,
    'total_value_usd', CASE
      WHEN v_pricing_complete THEN v_total_value ELSE NULL
    END,
    'cost_basis_usd', CASE
      WHEN v_pricing_complete AND v_basis_complete THEN v_total_basis
      ELSE NULL
    END,
    'unrealized_pnl_usd', CASE
      WHEN v_pricing_complete AND v_basis_complete
        THEN v_total_value - v_total_basis
      ELSE NULL
    END,
    'realized_pnl_usd', CASE
      WHEN v_realized_complete THEN v_realized ELSE NULL
    END,
    'pricing_complete', v_pricing_complete,
    'basis_complete', v_basis_complete,
    'realized_basis_complete', v_realized_complete,
    'history', v_history,
    'snapshot_at', v_now
  );
END;
$function$;
ALTER FUNCTION public.get_portfolio_accounting(uuid, jsonb, boolean)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_portfolio_accounting(uuid, jsonb, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_portfolio_accounting(uuid, jsonb, boolean)
  TO service_role;

CREATE OR REPLACE FUNCTION public.capture_portfolio_snapshots(p_prices jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_count integer := 0;
BEGIN
  FOR v_user_id IN
    SELECT DISTINCT wallet.user_id
    FROM public.wallet_balances AS wallet
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.portfolio_value_snapshots AS snapshot
      WHERE snapshot.user_id = wallet.user_id
        AND snapshot.snapshot_at >=
          clock_timestamp() - interval '23 hours'
    )
    ORDER BY wallet.user_id
  LOOP
    PERFORM public.get_portfolio_accounting(v_user_id, p_prices, true);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$function$;
ALTER FUNCTION public.capture_portfolio_snapshots(jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.capture_portfolio_snapshots(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.capture_portfolio_snapshots(jsonb)
  TO service_role;

CREATE TABLE public.market_alert_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX market_alert_push_subscriptions_user_idx
  ON public.market_alert_push_subscriptions (user_id);
ALTER TABLE public.market_alert_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.market_alert_push_subscriptions
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.market_alert_push_subscriptions
  TO authenticated, service_role;
CREATE POLICY market_alert_push_subscriptions_select_own
  ON public.market_alert_push_subscriptions FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY market_alert_push_subscriptions_insert_own
  ON public.market_alert_push_subscriptions FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY market_alert_push_subscriptions_update_own
  ON public.market_alert_push_subscriptions FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY market_alert_push_subscriptions_delete_own
  ON public.market_alert_push_subscriptions FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE TABLE public.market_alert_delivery_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  alert_id text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'delivered', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  UNIQUE (user_id, alert_id)
);
CREATE INDEX market_alert_delivery_pending_idx
  ON public.market_alert_delivery_outbox (created_at)
  WHERE status IN ('pending', 'sending');
ALTER TABLE public.market_alert_delivery_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.market_alert_delivery_outbox
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE, DELETE ON TABLE public.market_alert_delivery_outbox
  TO service_role;

CREATE OR REPLACE FUNCTION public.evaluate_market_price_alerts(p_prices jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_preferences record;
  v_item record;
  v_alert jsonb;
  v_next_alert jsonb;
  v_next_alerts jsonb;
  v_currency text;
  v_symbol text;
  v_condition text;
  v_threshold numeric;
  v_price numeric;
  v_triggered integer := 0;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF jsonb_typeof(p_prices) <> 'object' THEN
    RAISE EXCEPTION 'A price map is required.';
  END IF;

  FOR v_preferences IN
    SELECT preferences.user_id, preferences.price_alerts
    FROM public.user_watchlist_preferences AS preferences
    WHERE jsonb_array_length(preferences.price_alerts) > 0
    ORDER BY preferences.user_id
    FOR UPDATE SKIP LOCKED
  LOOP
    v_next_alerts := '[]'::jsonb;
    FOR v_item IN
      SELECT item.value, item.ordinality
      FROM jsonb_array_elements(v_preferences.price_alerts)
        WITH ORDINALITY AS item(value, ordinality)
      ORDER BY item.ordinality
    LOOP
      v_alert := v_item.value;
      v_next_alert := v_alert;
      v_currency := upper(COALESCE(v_alert ->> 'currency', ''));
      v_symbol := upper(COALESCE(v_alert ->> 'symbol', ''));
      v_condition := v_alert ->> 'condition';
      v_threshold := NULL;
      v_price := NULL;

      IF v_alert ->> 'triggeredAt' IS NULL
         AND v_currency ~ '^[A-Z]{3}$'
         AND v_symbol IN ('BTC', 'ETH', 'USDT', 'USDC', 'LTC', 'BNB', 'SOL', 'PRY')
         AND (v_symbol <> 'PRY' OR v_currency = 'USD')
         AND v_condition IN ('above', 'below')
         AND COALESCE(v_alert ->> 'threshold', '') ~ '^[0-9]+([.][0-9]+)?$'
         AND jsonb_typeof(p_prices -> v_currency) = 'object'
         AND jsonb_typeof(p_prices -> v_currency -> v_symbol) = 'number' THEN
        v_threshold := (v_alert ->> 'threshold')::numeric;
        v_price := (p_prices -> v_currency ->> v_symbol)::numeric;
        IF v_threshold > 0
           AND v_price > 0
           AND (
             (v_condition = 'above' AND v_price >= v_threshold)
             OR (v_condition = 'below' AND v_price <= v_threshold)
           ) THEN
          v_next_alert := jsonb_set(
            jsonb_set(v_alert, '{triggeredAt}', to_jsonb(v_now::text), true),
            '{triggeredPrice}',
            to_jsonb(v_price),
            true
          );
          IF v_alert ->> 'pushEnabled' = 'true'
             AND COALESCE(v_alert ->> 'id', '') ~
               '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' THEN
            INSERT INTO public.market_alert_delivery_outbox (
              user_id, alert_id, title, body
            ) VALUES (
              v_preferences.user_id,
              v_alert ->> 'id',
              v_symbol || ' price alert',
              v_symbol || ' reached ' || v_price::text || ' ' || v_currency ||
                ' (target ' ||
                CASE WHEN v_condition = 'above' THEN '≥ ' ELSE '≤ ' END ||
                v_threshold::text || ').'
            )
            ON CONFLICT (user_id, alert_id) DO NOTHING;
          END IF;
          v_triggered := v_triggered + 1;
        END IF;
      END IF;
      v_next_alerts := v_next_alerts || jsonb_build_array(v_next_alert);
    END LOOP;

    IF v_next_alerts IS DISTINCT FROM v_preferences.price_alerts THEN
      UPDATE public.user_watchlist_preferences
      SET price_alerts = v_next_alerts,
          updated_at = v_now
      WHERE user_id = v_preferences.user_id;
    END IF;
  END LOOP;

  RETURN v_triggered;
END;
$function$;
ALTER FUNCTION public.evaluate_market_price_alerts(jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.evaluate_market_price_alerts(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.evaluate_market_price_alerts(jsonb)
  TO service_role;

CREATE OR REPLACE FUNCTION public.claim_market_alert_deliveries()
RETURNS TABLE (
  id uuid,
  user_id uuid,
  title text,
  body text,
  attempts integer
)
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $function$
  WITH selected AS (
    SELECT outbox.id
    FROM public.market_alert_delivery_outbox AS outbox
    WHERE outbox.status = 'pending'
       OR (
         outbox.status = 'sending'
         AND outbox.updated_at < clock_timestamp() - interval '5 minutes'
       )
    ORDER BY outbox.created_at
    FOR UPDATE SKIP LOCKED
    LIMIT 50
  )
  UPDATE public.market_alert_delivery_outbox AS outbox
  SET status = 'sending',
      attempts = outbox.attempts + 1,
      updated_at = clock_timestamp()
  FROM selected
  WHERE outbox.id = selected.id
  RETURNING outbox.id, outbox.user_id, outbox.title, outbox.body,
            outbox.attempts
$function$;
ALTER FUNCTION public.claim_market_alert_deliveries() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_market_alert_deliveries()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_market_alert_deliveries()
  TO service_role;

CREATE OR REPLACE FUNCTION public.finish_market_alert_delivery(
  p_delivery_id uuid,
  p_succeeded boolean,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF p_delivery_id IS NULL OR p_succeeded IS NULL THEN
    RAISE EXCEPTION 'A delivery ID and result are required.';
  END IF;

  UPDATE public.market_alert_delivery_outbox
  SET status = CASE
        WHEN p_succeeded THEN 'delivered'
        WHEN attempts >= 5 THEN 'failed'
        ELSE 'pending'
      END,
      last_error = CASE
        WHEN p_succeeded THEN NULL
        ELSE left(COALESCE(p_error, 'Push delivery failed.'), 500)
      END,
      delivered_at = CASE
        WHEN p_succeeded THEN clock_timestamp()
        ELSE NULL
      END,
      updated_at = clock_timestamp()
  WHERE id = p_delivery_id AND status = 'sending';
END;
$function$;
ALTER FUNCTION public.finish_market_alert_delivery(uuid, boolean, text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.finish_market_alert_delivery(uuid, boolean, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finish_market_alert_delivery(uuid, boolean, text)
  TO service_role;

COMMIT;
