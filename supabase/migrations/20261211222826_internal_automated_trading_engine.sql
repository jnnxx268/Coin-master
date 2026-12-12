BEGIN;

DO $bot_engine_preflight$
BEGIN
  IF to_regclass('public.trading_accounts') IS NULL
     OR to_regclass('public.subscription_accounts') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('auth.jwt()') IS NULL THEN
    RAISE EXCEPTION 'Apply the subscription and trading account migrations first';
  END IF;
END;
$bot_engine_preflight$;

CREATE TABLE public.bot_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'stopped'
    CHECK (state IN ('stopped', 'running', 'paused')),
  strategy_key text NOT NULL DEFAULT 'ema_crossover_9_21_1h',
  fast_ema_period integer NOT NULL DEFAULT 9
    CHECK (fast_ema_period BETWEEN 2 AND 100),
  slow_ema_period integer NOT NULL DEFAULT 21
    CHECK (slow_ema_period BETWEEN 3 AND 200),
  stop_loss_pct numeric(8, 4) NOT NULL DEFAULT 2
    CHECK (stop_loss_pct > 0 AND stop_loss_pct <= 100),
  take_profit_pct numeric(8, 4) NOT NULL DEFAULT 4
    CHECK (take_profit_pct > 0 AND take_profit_pct <= 1000),
  risk_per_trade_pct numeric(8, 4) NOT NULL DEFAULT 1
    CHECK (risk_per_trade_pct > 0 AND risk_per_trade_pct <= 100),
  daily_loss_pause_pct numeric(8, 4) NOT NULL DEFAULT 3
    CHECK (daily_loss_pause_pct > 0 AND daily_loss_pause_pct <= 100),
  abnormal_move_pct numeric(8, 4) NOT NULL DEFAULT 10
    CHECK (abnormal_move_pct > 0 AND abnormal_move_pct <= 100),
  max_positions integer NOT NULL DEFAULT 3
    CHECK (max_positions BETWEEN 1 AND 10),
  allocated_capital numeric(18, 2) NOT NULL DEFAULT 5
    CHECK (allocated_capital >= 0),
  current_equity numeric(18, 2) NOT NULL DEFAULT 5
    CHECK (current_equity >= 0),
  realized_pnl numeric(18, 2) NOT NULL DEFAULT 0,
  last_tick_at timestamptz,
  pause_reason text,
  started_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.bot_trades (
  trade_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bot_action_id uuid NOT NULL,
  coin_id text NOT NULL,
  coin_symbol text NOT NULL,
  side text NOT NULL DEFAULT 'buy'
    CHECK (side = 'buy'),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'closed')),
  quantity numeric(24, 12) NOT NULL CHECK (quantity > 0),
  notional_value numeric(18, 2) NOT NULL CHECK (notional_value > 0),
  entry_price numeric(24, 12) NOT NULL CHECK (entry_price > 0),
  current_price numeric(24, 12),
  stop_loss_price numeric(24, 12) NOT NULL CHECK (stop_loss_price > 0),
  take_profit_price numeric(24, 12) NOT NULL CHECK (take_profit_price > 0),
  unrealized_pnl numeric(18, 2) NOT NULL DEFAULT 0,
  realized_pnl numeric(18, 2),
  close_reason text,
  close_price numeric(24, 12),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX bot_trades_action_unique ON public.bot_trades (bot_action_id);
CREATE INDEX bot_trades_user_status_open_idx
  ON public.bot_trades (user_id, status, opened_at DESC);

CREATE TABLE public.bot_trade_events (
  event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  trade_id uuid REFERENCES public.bot_trades(trade_id) ON DELETE SET NULL,
  event_kind text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bot_trade_events_user_created_idx
  ON public.bot_trade_events (user_id, created_at DESC);

CREATE TABLE public.bot_entry_signals (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  coin_id text NOT NULL,
  candle_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, coin_id, candle_at)
);

ALTER TABLE public.bot_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bot_trades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bot_trade_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bot_entry_signals ENABLE ROW LEVEL SECURITY;

CREATE POLICY bot_accounts_select_own
  ON public.bot_accounts FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY bot_trades_select_own
  ON public.bot_trades FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY bot_trade_events_select_own
  ON public.bot_trade_events FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY bot_entry_signals_select_own
  ON public.bot_entry_signals FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

REVOKE ALL ON TABLE
  public.bot_accounts,
  public.bot_trades,
  public.bot_trade_events,
  public.bot_entry_signals
FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE
  public.bot_accounts,
  public.bot_trades,
  public.bot_trade_events,
  public.bot_entry_signals
TO authenticated;

INSERT INTO public.bot_accounts (user_id, allocated_capital, current_equity)
SELECT
  account.user_id,
  account.highest_capital_allocation,
  account.balance
FROM public.trading_accounts AS account
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_my_bot_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_account public.bot_accounts%ROWTYPE;
  v_subscription public.subscription_accounts%ROWTYPE;
  v_trading public.trading_accounts%ROWTYPE;
  v_open jsonb;
  v_history jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_account FROM public.bot_accounts WHERE user_id = v_actor;
  IF NOT FOUND THEN
    INSERT INTO public.bot_accounts (user_id)
    SELECT v_actor
    ON CONFLICT (user_id) DO NOTHING;
    SELECT * INTO v_account FROM public.bot_accounts WHERE user_id = v_actor;
  END IF;
  SELECT * INTO v_subscription FROM public.subscription_accounts WHERE user_id = v_actor;
  SELECT * INTO v_trading FROM public.trading_accounts WHERE user_id = v_actor;

  SELECT COALESCE(jsonb_agg(to_jsonb(trade) ORDER BY trade.opened_at DESC), '[]'::jsonb)
  INTO v_open
  FROM public.bot_trades AS trade
  WHERE trade.user_id = v_actor AND trade.status = 'open';
  SELECT COALESCE(jsonb_agg(to_jsonb(trade) ORDER BY trade.closed_at DESC), '[]'::jsonb)
  INTO v_history
  FROM (
    SELECT * FROM public.bot_trades
    WHERE user_id = v_actor AND status = 'closed'
    ORDER BY closed_at DESC NULLS LAST
    LIMIT 50
  ) AS trade;

  RETURN jsonb_build_object(
    'bot', to_jsonb(v_account),
    'subscription', jsonb_build_object(
      'current_plan', v_subscription.current_plan,
      'expires_at', v_subscription.expires_at,
      'effective_plan', CASE
        WHEN v_subscription.current_plan <> 'free'
          AND v_subscription.expires_at > statement_timestamp()
        THEN v_subscription.current_plan
        ELSE 'free'
      END
    ),
    'trading_account', jsonb_build_object(
      'balance', v_trading.balance,
      'highest_capital_allocation', v_trading.highest_capital_allocation
    ),
    'open_trades', v_open,
    'history', v_history
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.configure_my_bot(
  p_fast_ema_period integer,
  p_slow_ema_period integer,
  p_stop_loss_pct numeric,
  p_take_profit_pct numeric,
  p_risk_per_trade_pct numeric,
  p_daily_loss_pause_pct numeric,
  p_abnormal_move_pct numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_account public.bot_accounts%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_fast_ema_period IS NULL OR p_slow_ema_period IS NULL
     OR p_fast_ema_period < 2 OR p_slow_ema_period <= p_fast_ema_period
     OR p_slow_ema_period > 100
     OR p_stop_loss_pct IS NULL OR p_stop_loss_pct <= 0 OR p_stop_loss_pct > 2
     OR p_take_profit_pct IS NULL OR p_take_profit_pct <= 0 OR p_take_profit_pct > 4
     OR p_risk_per_trade_pct IS NULL OR p_risk_per_trade_pct <= 0 OR p_risk_per_trade_pct > 1
     OR p_daily_loss_pause_pct IS NULL OR p_daily_loss_pause_pct <= 0 OR p_daily_loss_pause_pct > 3
     OR p_abnormal_move_pct IS NULL OR p_abnormal_move_pct <= 0 OR p_abnormal_move_pct > 10 THEN
    RAISE EXCEPTION 'Bot settings exceed the approved strategy or risk limits.';
  END IF;

  INSERT INTO public.bot_accounts (user_id)
  VALUES (v_actor)
  ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.bot_accounts
  SET fast_ema_period = p_fast_ema_period,
      slow_ema_period = p_slow_ema_period,
      stop_loss_pct = p_stop_loss_pct,
      take_profit_pct = p_take_profit_pct,
      risk_per_trade_pct = p_risk_per_trade_pct,
      daily_loss_pause_pct = p_daily_loss_pause_pct,
      abnormal_move_pct = p_abnormal_move_pct,
      updated_at = clock_timestamp()
  WHERE user_id = v_actor
  RETURNING * INTO v_account;

  INSERT INTO public.bot_trade_events (user_id, event_kind, details)
  VALUES (
    v_actor,
    'strategy_configured',
    jsonb_build_object(
      'fast_ema_period', v_account.fast_ema_period,
      'slow_ema_period', v_account.slow_ema_period,
      'stop_loss_pct', v_account.stop_loss_pct,
      'take_profit_pct', v_account.take_profit_pct,
      'risk_per_trade_pct', v_account.risk_per_trade_pct,
      'daily_loss_pause_pct', v_account.daily_loss_pause_pct,
      'abnormal_move_pct', v_account.abnormal_move_pct
    )
  );
  RETURN to_jsonb(v_account);
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_bot_state(
  p_action text,
  p_action_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_account public.bot_accounts%ROWTYPE;
  v_subscription public.subscription_accounts%ROWTYPE;
  v_trading public.trading_accounts%ROWTYPE;
  v_effective_plan text;
  v_max_positions integer;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_action_id IS NULL OR v_action NOT IN ('start', 'pause', 'stop') THEN
    RAISE EXCEPTION 'A valid bot action and action ID are required.';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    71624,
    pg_catalog.hashtext(p_action_id::text)
  );

  INSERT INTO public.bot_accounts (user_id)
  VALUES (v_actor)
  ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO v_account FROM public.bot_accounts WHERE user_id = v_actor FOR UPDATE;
  SELECT * INTO v_subscription FROM public.subscription_accounts WHERE user_id = v_actor;
  SELECT * INTO v_trading FROM public.trading_accounts WHERE user_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The subscription or trading account is missing.';
  END IF;

  v_effective_plan := CASE
    WHEN v_subscription.current_plan <> 'free'
      AND v_subscription.expires_at > v_now
    THEN v_subscription.current_plan
    ELSE 'free'
  END;

  IF v_action = 'start' THEN
    IF v_effective_plan = 'free' THEN
      RAISE EXCEPTION 'A paid, active subscription is required to start the bot.';
    END IF;
    IF v_trading.balance <= 0 THEN
      RAISE EXCEPTION 'Trading capital is exhausted. An administrator must approve a new allocation before starting the bot.';
    END IF;
    v_max_positions := CASE v_effective_plan
      WHEN 'starter' THEN 1
      WHEN 'pro' THEN 2
      WHEN 'advanced' THEN 3
      ELSE 0
    END;
    UPDATE public.bot_accounts
    SET state = 'running',
        max_positions = v_max_positions,
        allocated_capital = v_trading.highest_capital_allocation,
        current_equity = v_trading.balance,
        pause_reason = NULL,
        started_at = COALESCE(started_at, v_now),
        updated_at = v_now
    WHERE user_id = v_actor;
  ELSE
    UPDATE public.bot_accounts
    SET state = CASE WHEN v_action = 'pause' THEN 'paused' ELSE 'stopped' END,
        pause_reason = CASE
          WHEN v_action = 'pause' THEN 'Paused by user'
          ELSE NULL
        END,
        updated_at = v_now
    WHERE user_id = v_actor;
  END IF;

  INSERT INTO public.bot_trade_events (
    user_id, trade_id, event_kind, details
  )
  VALUES (
    v_actor,
    NULL,
    'bot_control',
    jsonb_build_object(
      'action', v_action,
      'action_id', p_action_id,
      'effective_plan', v_effective_plan
    )
  );

  RETURN jsonb_build_object(
    'state', CASE WHEN v_action = 'start' THEN 'running'
                   WHEN v_action = 'pause' THEN 'paused'
                   ELSE 'stopped' END,
    'effective_plan', v_effective_plan
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.close_my_bot_trade(
  p_trade_id uuid,
  p_action_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_trade public.bot_trades%ROWTYPE;
  v_account public.bot_accounts%ROWTYPE;
  v_trading public.trading_accounts%ROWTYPE;
  v_close_price numeric(24, 12);
  v_realized numeric(18, 2);
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_trade_id IS NULL OR p_action_id IS NULL THEN
    RAISE EXCEPTION 'A trade and action ID are required.';
  END IF;
  SELECT * INTO v_trade
  FROM public.bot_trades
  WHERE trade_id = p_trade_id AND user_id = v_actor
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The bot trade was not found.';
  END IF;
  IF v_trade.status <> 'open' THEN
    RAISE EXCEPTION 'Only open bot trades can be closed.';
  END IF;
  v_close_price := COALESCE(v_trade.current_price, v_trade.entry_price);

  v_realized := round(
    (v_close_price - v_trade.entry_price) * v_trade.quantity,
    2
  );
  UPDATE public.bot_trades
  SET status = 'closed',
      close_reason = 'manual',
      close_price = v_close_price,
      current_price = v_close_price,
      unrealized_pnl = 0,
      realized_pnl = v_realized,
      closed_at = clock_timestamp(),
      updated_at = clock_timestamp()
  WHERE trade_id = v_trade.trade_id;

  UPDATE public.trading_accounts
  SET balance = GREATEST(balance + v_realized, 0),
      updated_at = clock_timestamp()
  WHERE user_id = v_actor
  RETURNING * INTO v_trading;
  UPDATE public.bot_accounts
  SET current_equity = v_trading.balance,
      realized_pnl = realized_pnl + v_realized,
      updated_at = clock_timestamp()
  WHERE user_id = v_actor
  RETURNING * INTO v_account;
  INSERT INTO public.bot_trade_events (
    user_id, trade_id, event_kind, details
  )
  VALUES (
    v_actor,
    v_trade.trade_id,
    'trade_closed',
    jsonb_build_object(
      'close_reason', 'manual',
      'close_price', v_close_price,
      'realized_pnl', v_realized,
      'action_id', p_action_id
    )
  );

  RETURN jsonb_build_object(
    'trade_id', v_trade.trade_id,
    'status', 'closed',
    'close_reason', 'manual',
    'realized_pnl', v_realized
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.ema_series(
  p_prices jsonb,
  p_period integer
)
RETURNS numeric[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v_values numeric[] := ARRAY[]::numeric[];
  v_ema numeric[] := ARRAY[]::numeric[];
  v_k numeric;
  v_seed numeric;
  v_latest numeric;
  v_point jsonb;
  v_index integer := 0;
BEGIN
  IF p_prices IS NULL
     OR p_period IS NULL
     OR p_period < 2
     OR jsonb_typeof(p_prices) <> 'array' THEN
    RETURN v_ema;
  END IF;
  FOR v_point IN SELECT * FROM jsonb_array_elements(p_prices)
  LOOP
    v_latest := NULLIF((v_point ->> 1), '')::numeric;
    IF v_latest IS NOT NULL AND v_latest > 0 THEN
      v_values := array_append(v_values, v_latest);
    END IF;
  END LOOP;
  IF array_length(v_values, 1) IS NULL OR array_length(v_values, 1) < p_period THEN
    RETURN v_ema;
  END IF;

  v_seed := 0;
  FOR v_index IN 1..p_period LOOP
    v_seed := v_seed + v_values[v_index];
  END LOOP;
  v_seed := v_seed / p_period;
  v_ema := array_append(v_ema, v_seed);
  v_k := 2::numeric / (p_period + 1)::numeric;
  FOR v_index IN (p_period + 1)..array_length(v_values, 1) LOOP
    v_seed := (v_values[v_index] * v_k) + (v_seed * (1 - v_k));
    v_ema := array_append(v_ema, v_seed);
  END LOOP;
  RETURN v_ema;
END;
$function$;

CREATE OR REPLACE FUNCTION public.engine_tick(
  p_market_snapshot jsonb,
  p_action_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_jwt_role text := COALESCE(auth.jwt() ->> 'role', '');
  v_account public.bot_accounts%ROWTYPE;
  v_trade public.bot_trades%ROWTYPE;
  v_subscription public.subscription_accounts%ROWTYPE;
  v_trading public.trading_accounts%ROWTYPE;
  v_coin jsonb;
  v_prices jsonb;
  v_fast numeric[];
  v_slow numeric[];
  v_last_price numeric;
  v_previous_price numeric;
  v_fast_latest numeric;
  v_fast_previous numeric;
  v_slow_latest numeric;
  v_slow_previous numeric;
  v_spike_pct numeric;
  v_cross_up boolean;
  v_cross_down boolean;
  v_open_count integer;
  v_open_count_plan integer;
  v_open_notional numeric(18, 2);
  v_available numeric(18, 2);
  v_risk_amount numeric(18, 2);
  v_notional numeric(18, 2);
  v_quantity numeric(24, 12);
  v_realized numeric(18, 2);
  v_daily_closed numeric(18, 2);
  v_daily_open numeric(18, 2);
  v_daily_loss numeric(18, 2);
  v_close_price numeric(24, 12);
  v_close_reason text;
  v_current_price numeric;
  v_signal_at timestamptz;
  v_effective_plan text;
  v_can_open boolean;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Engine execution requires the server service role.';
  END IF;
  IF p_action_id IS NULL
     OR p_market_snapshot IS NULL
     OR jsonb_typeof(p_market_snapshot) <> 'object'
     OR jsonb_typeof(p_market_snapshot -> 'coins') <> 'array' THEN
    RAISE EXCEPTION 'A valid market snapshot and engine action ID are required.';
  END IF;

  FOR v_account IN
    SELECT account.*
    FROM public.bot_accounts AS account
    WHERE account.state = 'running'
       OR EXISTS (
         SELECT 1 FROM public.bot_trades AS trade
         WHERE trade.user_id = account.user_id AND trade.status = 'open'
       )
    FOR UPDATE
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      71625,
      pg_catalog.hashtext(v_account.user_id::text)
    );
    SELECT * INTO v_subscription
    FROM public.subscription_accounts
    WHERE user_id = v_account.user_id;
    SELECT * INTO v_trading
    FROM public.trading_accounts
    WHERE user_id = v_account.user_id;
    v_effective_plan := CASE
      WHEN v_subscription.current_plan <> 'free'
       AND v_subscription.expires_at > v_now
      THEN v_subscription.current_plan
      ELSE 'free'
    END;
    v_can_open := v_account.state = 'running'
      AND v_effective_plan <> 'free'
      AND FOUND;
    IF v_account.state = 'running' AND NOT v_can_open THEN
      UPDATE public.bot_accounts
      SET state = 'paused',
          pause_reason = 'Subscription expired or inactive',
          updated_at = v_now
      WHERE user_id = v_account.user_id;
      INSERT INTO public.bot_trade_events (user_id, event_kind, details)
      VALUES (
        v_account.user_id,
        'bot_paused',
        jsonb_build_object('reason', 'Subscription expired or inactive')
      );
    ELSIF v_account.state = 'running' AND v_trading.balance <= 0 THEN
      UPDATE public.bot_accounts
      SET state = 'paused',
          pause_reason = 'Trading capital exhausted',
          updated_at = v_now
      WHERE user_id = v_account.user_id;
      INSERT INTO public.bot_trade_events (user_id, event_kind, details)
      VALUES (
        v_account.user_id,
        'bot_paused',
        jsonb_build_object('reason', 'Trading capital exhausted')
      );
      v_can_open := false;
    END IF;

    UPDATE public.bot_accounts
    SET allocated_capital = GREATEST(v_trading.highest_capital_allocation, 0),
        current_equity = GREATEST(v_trading.balance, 0),
        last_tick_at = v_now,
        updated_at = v_now
    WHERE user_id = v_account.user_id;

    FOR v_trade IN
      SELECT * FROM public.bot_trades
      WHERE user_id = v_account.user_id AND status = 'open'
      FOR UPDATE
    LOOP
      v_last_price := NULL;
      v_current_price := NULL;
      v_close_reason := NULL;
      FOR v_coin IN
        SELECT * FROM jsonb_array_elements(p_market_snapshot -> 'coins')
      LOOP
        IF v_coin ->> 'coin_id' = v_trade.coin_id THEN
          v_prices := v_coin -> 'prices';
          v_current_price := NULLIF(v_coin ->> 'current_price', '')::numeric;
          IF jsonb_array_length(v_prices) > 0 THEN
            v_last_price := NULLIF(
              (v_prices -> (jsonb_array_length(v_prices) - 1) ->> 1),
              ''
            )::numeric;
          END IF;
          EXIT;
        END IF;
      END LOOP;
      IF v_current_price IS NULL OR v_current_price <= 0 THEN
        CONTINUE;
      END IF;

      IF v_current_price <= v_trade.stop_loss_price THEN
        v_close_reason := 'stop_loss';
      ELSIF v_current_price >= v_trade.take_profit_price THEN
        v_close_reason := 'take_profit';
      ELSE
        v_prices := NULL;
        FOR v_coin IN
          SELECT * FROM jsonb_array_elements(p_market_snapshot -> 'coins')
        LOOP
          IF v_coin ->> 'coin_id' = v_trade.coin_id THEN
            v_prices := v_coin -> 'prices';
            EXIT;
          END IF;
        END LOOP;
        IF v_last_price IS NOT NULL
           AND jsonb_array_length(COALESCE(v_prices, '[]'::jsonb)) >= v_account.slow_ema_period + 2 THEN
          v_fast := public.ema_series(v_prices, v_account.fast_ema_period);
          v_slow := public.ema_series(v_prices, v_account.slow_ema_period);
          IF array_length(v_fast, 1) >= 2 AND array_length(v_slow, 1) >= 2 THEN
            v_fast_latest := v_fast[array_length(v_fast, 1)];
            v_fast_previous := v_fast[array_length(v_fast, 1) - 1];
            v_slow_latest := v_slow[array_length(v_slow, 1)];
            v_slow_previous := v_slow[array_length(v_slow, 1) - 1];
            v_cross_down :=
              v_fast_previous >= v_slow_previous
              AND v_fast_latest < v_slow_latest;
            IF v_cross_down THEN
              v_close_reason := 'ema_cross_down';
            END IF;
          END IF;
        END IF;
      END IF;

      IF v_close_reason IS NULL THEN
        UPDATE public.bot_trades
        SET current_price = v_current_price,
            unrealized_pnl = round(
              (v_current_price - entry_price) * quantity,
              2
            ),
            updated_at = v_now
        WHERE trade_id = v_trade.trade_id;
        CONTINUE;
      END IF;

      v_close_price := v_current_price;
      v_realized := round(
        (v_close_price - v_trade.entry_price) * v_trade.quantity,
        2
      );
      UPDATE public.bot_trades
      SET status = 'closed',
          close_reason = v_close_reason,
          close_price = v_close_price,
          current_price = v_close_price,
          unrealized_pnl = 0,
          realized_pnl = v_realized,
          closed_at = v_now,
          updated_at = v_now
      WHERE trade_id = v_trade.trade_id;
      UPDATE public.trading_accounts
      SET balance = GREATEST(balance + v_realized, 0),
          updated_at = v_now
      WHERE user_id = v_account.user_id
      RETURNING * INTO v_trading;
      UPDATE public.bot_accounts
      SET current_equity = v_trading.balance,
          realized_pnl = realized_pnl + v_realized,
          updated_at = v_now
      WHERE user_id = v_account.user_id;
      INSERT INTO public.bot_trade_events (
        user_id, trade_id, event_kind, details
      )
      VALUES (
        v_account.user_id,
        v_trade.trade_id,
        'trade_closed',
        jsonb_build_object(
          'close_reason', v_close_reason,
          'close_price', v_close_price,
          'realized_pnl', v_realized,
          'engine_action_id', p_action_id
        )
      );
    END LOOP;

    SELECT count(*), COALESCE(sum(notional_value), 0)
    INTO v_open_count, v_open_notional
    FROM public.bot_trades
    WHERE user_id = v_account.user_id AND status = 'open';

    SELECT COALESCE(sum(realized_pnl), 0)
    INTO v_daily_closed
    FROM public.bot_trades
    WHERE user_id = v_account.user_id
      AND status = 'closed'
      AND closed_at >= date_trunc('day', v_now);
    SELECT COALESCE(sum(unrealized_pnl), 0)
    INTO v_daily_open
    FROM public.bot_trades
    WHERE user_id = v_account.user_id AND status = 'open';
    v_daily_loss := v_daily_closed + v_daily_open;
    IF v_daily_loss <=
       -(v_account.allocated_capital * v_account.daily_loss_pause_pct / 100) THEN
      UPDATE public.bot_accounts
      SET state = 'paused',
          pause_reason = 'Daily loss limit reached',
          updated_at = v_now
      WHERE user_id = v_account.user_id;
      INSERT INTO public.bot_trade_events (user_id, event_kind, details)
      VALUES (
        v_account.user_id,
        'bot_paused',
        jsonb_build_object(
          'reason', 'Daily loss limit reached',
          'daily_loss', v_daily_loss
        )
      );
      CONTINUE;
    END IF;

    IF NOT v_can_open THEN
      CONTINUE;
    END IF;
    v_open_count_plan := CASE v_effective_plan
      WHEN 'starter' THEN 1
      WHEN 'pro' THEN 2
      WHEN 'advanced' THEN 3
      ELSE 0
    END;
    IF v_open_count >= LEAST(v_account.max_positions, v_open_count_plan) THEN
      CONTINUE;
    END IF;

    v_available := GREATEST(
      LEAST(v_account.allocated_capital, v_trading.balance) -
        v_open_notional,
      0
    );
    IF v_available < 0.01 THEN
      CONTINUE;
    END IF;

    FOR v_coin IN
      SELECT * FROM jsonb_array_elements(p_market_snapshot -> 'coins')
    LOOP
      EXIT WHEN v_open_count >= LEAST(v_account.max_positions, v_open_count_plan);
      IF EXISTS (
        SELECT 1 FROM public.bot_trades
        WHERE user_id = v_account.user_id
          AND coin_id = v_coin ->> 'coin_id'
          AND status = 'open'
      ) THEN
        CONTINUE;
      END IF;

      v_prices := v_coin -> 'prices';
      IF jsonb_array_length(COALESCE(v_prices, '[]'::jsonb))
         < v_account.slow_ema_period + 2 THEN
        CONTINUE;
      END IF;
      v_fast := public.ema_series(v_prices, v_account.fast_ema_period);
      v_slow := public.ema_series(v_prices, v_account.slow_ema_period);
      IF array_length(v_fast, 1) < 2 OR array_length(v_slow, 1) < 2 THEN
        CONTINUE;
      END IF;

      v_last_price := NULLIF(
        (v_prices -> (jsonb_array_length(v_prices) - 1) ->> 1),
        ''
      )::numeric;
      v_previous_price := NULLIF(
        (v_prices -> (jsonb_array_length(v_prices) - 2) ->> 1),
        ''
      )::numeric;
      IF v_last_price IS NULL OR v_previous_price IS NULL
         OR v_previous_price <= 0 OR v_last_price <= 0 THEN
        CONTINUE;
      END IF;
      v_signal_at := to_timestamp(
        NULLIF(
          (v_prices -> (jsonb_array_length(v_prices) - 1) ->> 0),
          ''
        )::numeric / 1000
      );
      v_current_price := NULLIF(v_coin ->> 'current_price', '')::numeric;
      IF v_signal_at IS NULL OR v_current_price IS NULL
         OR v_current_price <= 0 THEN
        CONTINUE;
      END IF;
      v_spike_pct := abs(v_last_price - v_previous_price) /
                     v_previous_price * 100;
      IF v_spike_pct > v_account.abnormal_move_pct THEN
        CONTINUE;
      END IF;

      v_fast_latest := v_fast[array_length(v_fast, 1)];
      v_fast_previous := v_fast[array_length(v_fast, 1) - 1];
      v_slow_latest := v_slow[array_length(v_slow, 1)];
      v_slow_previous := v_slow[array_length(v_slow, 1) - 1];
      v_cross_up :=
        v_fast_previous <= v_slow_previous
        AND v_fast_latest > v_slow_latest
        AND v_current_price > v_slow_latest;
      IF NOT v_cross_up THEN
        CONTINUE;
      END IF;

      v_risk_amount := round(
        v_account.allocated_capital * v_account.risk_per_trade_pct / 100,
        2
      );
      v_notional := round(
        v_risk_amount / (v_account.stop_loss_pct / 100),
        2
      );
      v_available := GREATEST(
        LEAST(v_account.allocated_capital, v_trading.balance) -
        COALESCE((
          SELECT sum(notional_value)
          FROM public.bot_trades
          WHERE user_id = v_account.user_id AND status = 'open'
        ), 0),
        0
      );
      v_notional := LEAST(v_notional, v_available);
      IF v_notional < 0.01 THEN
        CONTINUE;
      END IF;

      INSERT INTO public.bot_entry_signals (
        user_id, coin_id, candle_at
      )
      VALUES (
        v_account.user_id,
        v_coin ->> 'coin_id',
        v_signal_at
      )
      ON CONFLICT DO NOTHING;
      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      v_quantity := round(v_notional / v_current_price, 12);
      INSERT INTO public.bot_trades (
        user_id,
        bot_action_id,
        coin_id,
        coin_symbol,
        quantity,
        notional_value,
        entry_price,
        current_price,
        stop_loss_price,
        take_profit_price
      )
      VALUES (
        v_account.user_id,
        gen_random_uuid(),
        v_coin ->> 'coin_id',
        upper(COALESCE(v_coin ->> 'symbol', '')),
        v_quantity,
        round(v_quantity * v_last_price, 2),
        v_current_price,
        v_current_price,
        round(v_current_price * (1 - v_account.stop_loss_pct / 100), 12),
        round(v_current_price * (1 + v_account.take_profit_pct / 100), 12)
      )
      RETURNING * INTO v_trade;
      v_open_count := v_open_count + 1;
      INSERT INTO public.bot_trade_events (
        user_id, trade_id, event_kind, details
      )
      VALUES (
        v_account.user_id,
        v_trade.trade_id,
        'trade_opened',
        jsonb_build_object(
          'coin_id', v_trade.coin_id,
          'entry_price', v_current_price,
          'stop_loss_price', v_trade.stop_loss_price,
          'take_profit_price', v_trade.take_profit_price,
          'notional_value', v_trade.notional_value,
          'engine_action_id', p_action_id,
          'strategy', 'ema_crossover_9_21_1h'
        )
      );
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'engine_action_id', p_action_id,
    'processed_at', v_now
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_my_bot_status() FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.configure_my_bot(integer, integer, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.set_bot_state(text, uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.close_my_bot_trade(uuid, uuid) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.ema_series(jsonb, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.engine_tick(jsonb, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_my_bot_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.configure_my_bot(integer, integer, numeric, numeric, numeric, numeric, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_bot_state(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_my_bot_trade(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.engine_tick(jsonb, uuid) TO service_role;

ALTER FUNCTION public.get_my_bot_status() OWNER TO postgres;
ALTER FUNCTION public.configure_my_bot(integer, integer, numeric, numeric, numeric, numeric, numeric) OWNER TO postgres;
ALTER FUNCTION public.set_bot_state(text, uuid) OWNER TO postgres;
ALTER FUNCTION public.close_my_bot_trade(uuid, uuid) OWNER TO postgres;
ALTER FUNCTION public.ema_series(jsonb, integer) OWNER TO postgres;
ALTER FUNCTION public.engine_tick(jsonb, uuid) OWNER TO postgres;

COMMIT;
