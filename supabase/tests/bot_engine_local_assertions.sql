\set ON_ERROR_STOP on

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES (
  '83000000-0000-0000-0000-000000000001',
  'bot-engine-user@example.test',
  '{
    "first_name":"Bot",
    "last_name":"Tester",
    "username":"bot_engine_tester",
    "date_of_birth":"1990-01-15",
    "country_code":"US",
    "preferred_language":"English",
    "currency_code":"USD",
    "selected_plan":"free"
  }'::jsonb
);

UPDATE public.subscription_accounts
SET current_plan = 'pro',
    approved_at = now(),
    expires_at = now() + interval '1 month'
WHERE user_id = '83000000-0000-0000-0000-000000000001';
UPDATE public.trading_accounts
SET balance = 55,
    highest_capital_allocation = 55
WHERE user_id = '83000000-0000-0000-0000-000000000001';
UPDATE public.bot_accounts
SET state = 'stopped',
    allocated_capital = 55,
    current_equity = 55
WHERE user_id = '83000000-0000-0000-0000-000000000001';

DO $assert_bot_permissions$
BEGIN
  IF has_table_privilege('authenticated', 'public.bot_accounts', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.bot_trades', 'INSERT')
     OR has_table_privilege('authenticated', 'public.bot_entry_signals', 'INSERT')
     OR NOT has_function_privilege(
       'authenticated',
       'public.configure_my_bot(integer, integer, numeric, numeric, numeric, numeric, numeric)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'authenticated',
       'public.engine_tick(jsonb, uuid)',
       'EXECUTE'
     )
     OR NOT has_function_privilege(
       'service_role',
       'public.engine_tick(jsonb, uuid)',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Bot table or RPC grants are not least-privilege';
  END IF;
END;
$assert_bot_permissions$;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '83000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"83000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
SELECT public.configure_my_bot(9, 21, 2, 4, 1, 3, 10);
SELECT public.set_bot_state(
  'start',
  '84000000-0000-0000-0000-000000000001'
);
SELECT public.get_my_bot_status();
DO $assert_bot_config_limits$
BEGIN
  BEGIN
    PERFORM public.configure_my_bot(9, 21, 2, 4, 1.01, 3, 10);
    RAISE EXCEPTION 'Bot risk above the approved cap unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM = 'Bot risk above the approved cap unexpectedly succeeded' THEN
        RAISE;
      END IF;
  END;
END;
$assert_bot_config_limits$;
COMMIT;

DO $assert_bot_started$
BEGIN
  IF (SELECT state FROM public.bot_accounts
      WHERE user_id = '83000000-0000-0000-0000-000000000001') <> 'running'
     OR (SELECT max_positions FROM public.bot_accounts
         WHERE user_id = '83000000-0000-0000-0000-000000000001') <> 2 THEN
    RAISE EXCEPTION 'Eligible subscription did not start bot with its plan limit';
  END IF;
END;
$assert_bot_started$;

CREATE TEMP TABLE bot_test_snapshots (
  initial_snapshot jsonb NOT NULL,
  exit_snapshot jsonb NOT NULL,
  stop_entry_snapshot jsonb NOT NULL,
  stop_exit_snapshot jsonb NOT NULL
);
GRANT SELECT ON bot_test_snapshots TO service_role;

INSERT INTO bot_test_snapshots
SELECT
  jsonb_build_object(
    'coins',
    jsonb_build_array(
      jsonb_build_object(
        'coin_id', 'bitcoin',
        'symbol', 'btc',
        'current_price', latest.price,
        'prices', history.points
      )
    )
  ),
  jsonb_build_object(
    'coins',
    jsonb_build_array(
      jsonb_build_object(
        'coin_id', 'bitcoin',
        'symbol', 'btc',
        'current_price', latest.price * 1.05,
        'prices', history.points
      )
    )
  ),
  jsonb_build_object(
    'coins',
    jsonb_build_array(
      jsonb_build_object(
        'coin_id', 'bitcoin',
        'symbol', 'btc',
        'current_price', latest.price,
        'prices', stop_history.points
      )
    )
  ),
  jsonb_build_object(
    'coins',
    jsonb_build_array(
      jsonb_build_object(
        'coin_id', 'bitcoin',
        'symbol', 'btc',
        'current_price', latest.price * 0.97,
        'prices', stop_history.points
      )
    )
  )
FROM (
  SELECT jsonb_agg(
    jsonb_build_array(
      extract(epoch FROM (
        date_trunc('hour', now()) - interval '100 hours' +
        candles.idx * interval '1 hour'
      )) * 1000,
      candles.price
    )
    ORDER BY candles.idx
  ) AS points
  FROM (
    SELECT idx,
      CASE
        WHEN idx <= 29 THEN 100 - idx * 0.25
        ELSE 92.75 + (idx - 29) * 0.8
      END AS price
    FROM generate_series(0, 36) AS idx
  ) AS candles
) AS history
CROSS JOIN LATERAL (
  SELECT (history.points -> (jsonb_array_length(history.points) - 1) ->> 1)::numeric AS price
) AS latest
CROSS JOIN LATERAL (
  SELECT jsonb_agg(
    jsonb_build_array(
      ((point.value ->> 0)::numeric + 3600000),
      point.value -> 1
    )
    ORDER BY point.ordinality
  ) AS points
  FROM jsonb_array_elements(history.points) WITH ORDINALITY AS point(value, ordinality)
) AS stop_history;

BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  '{"role":"service_role"}',
  true
);
SELECT public.engine_tick(
  (SELECT initial_snapshot FROM bot_test_snapshots),
  '84000000-0000-0000-0000-000000000002'
);
COMMIT;

DO $assert_bot_entry_accounting$
DECLARE
  v_trade public.bot_trades%ROWTYPE;
BEGIN
  SELECT * INTO v_trade
  FROM public.bot_trades
  WHERE user_id = '83000000-0000-0000-0000-000000000001'
    AND status = 'open';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EMA entry signal did not create an internal position';
  END IF;
  IF v_trade.notional_value > 55
     OR (v_trade.entry_price - v_trade.stop_loss_price) * v_trade.quantity > 0.56
     OR (SELECT count(*) FROM public.bot_trade_events
         WHERE user_id = '83000000-0000-0000-0000-000000000001'
           AND event_kind = 'trade_opened') <> 1 THEN
    RAISE EXCEPTION 'Bot entry exceeded allocated capital or risk safeguards';
  END IF;
END;
$assert_bot_entry_accounting$;

BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  '{"role":"service_role"}',
  true
);
SELECT public.engine_tick(
  (SELECT exit_snapshot FROM bot_test_snapshots),
  '84000000-0000-0000-0000-000000000003'
);
COMMIT;

DO $assert_bot_take_profit$
BEGIN
  IF (SELECT count(*) FROM public.bot_trades
      WHERE user_id = '83000000-0000-0000-0000-000000000001'
        AND status = 'closed'
        AND close_reason = 'take_profit') <> 1
     OR (SELECT balance FROM public.trading_accounts
         WHERE user_id = '83000000-0000-0000-0000-000000000001') <= 55
     OR (SELECT realized_pnl FROM public.bot_accounts
         WHERE user_id = '83000000-0000-0000-0000-000000000001') <= 0 THEN
    RAISE EXCEPTION 'Take-profit exit did not settle P&L into the isolated trading account';
  END IF;
END;
$assert_bot_take_profit$;

BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  '{"role":"service_role"}',
  true
);
SELECT public.engine_tick(
  (SELECT initial_snapshot FROM bot_test_snapshots),
  '84000000-0000-0000-0000-000000000007'
);
COMMIT;

DO $assert_no_repeated_candle_reentry$
BEGIN
  IF (SELECT count(*) FROM public.bot_trades
      WHERE user_id = '83000000-0000-0000-0000-000000000001') <> 1
     OR (SELECT count(*) FROM public.bot_entry_signals
         WHERE user_id = '83000000-0000-0000-0000-000000000001') <> 1 THEN
    RAISE EXCEPTION 'A repeated hourly crossover reopened a closed position';
  END IF;
END;
$assert_no_repeated_candle_reentry$;
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  '{"role":"service_role"}',
  true
);
SELECT public.engine_tick(
  (SELECT stop_entry_snapshot FROM bot_test_snapshots),
  '84000000-0000-0000-0000-000000000004'
);
COMMIT;

UPDATE public.subscription_accounts
SET expires_at = now() - interval '1 minute'
WHERE user_id = '83000000-0000-0000-0000-000000000001';
BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  '{"role":"service_role"}',
  true
);
SELECT public.engine_tick(
  (SELECT stop_exit_snapshot FROM bot_test_snapshots),
  '84000000-0000-0000-0000-000000000005'
);
COMMIT;

DO $assert_bot_stop_loss_and_signal_idempotency$
BEGIN
  IF (SELECT count(*) FROM public.bot_trades
      WHERE user_id = '83000000-0000-0000-0000-000000000001'
        AND status = 'closed'
        AND close_reason = 'stop_loss') <> 1
     OR (SELECT count(*) FROM public.bot_entry_signals
         WHERE user_id = '83000000-0000-0000-0000-000000000001') <> 2
     OR (SELECT count(*) FROM public.bot_trades
         WHERE user_id = '83000000-0000-0000-0000-000000000001') <> 2
     OR (SELECT count(*) FROM public.bot_trade_events
         WHERE user_id = '83000000-0000-0000-0000-000000000001'
           AND event_kind = 'trade_opened') <> 2 THEN
    RAISE EXCEPTION 'Stop-loss accounting or per-candle signal idempotency failed';
  END IF;
END;
$assert_bot_stop_loss_and_signal_idempotency$;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '83000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"83000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
SELECT public.set_bot_state(
  'pause',
  '84000000-0000-0000-0000-000000000006'
);
COMMIT;

DO $assert_bot_controls$
BEGIN
  IF (SELECT state FROM public.bot_accounts
      WHERE user_id = '83000000-0000-0000-0000-000000000001') <> 'paused' THEN
    RAISE EXCEPTION 'User bot pause control did not persist';
  END IF;
END;
$assert_bot_controls$;

UPDATE public.subscription_accounts
SET current_plan = 'pro',
    approved_at = now(),
    expires_at = now() + interval '1 month'
WHERE user_id = '83000000-0000-0000-0000-000000000001';
UPDATE public.trading_accounts
SET balance = 0,
    highest_capital_allocation = 55
WHERE user_id = '83000000-0000-0000-0000-000000000001';
UPDATE public.bot_accounts
SET state = 'running',
    allocated_capital = 55,
    current_equity = 0,
    pause_reason = NULL
WHERE user_id = '83000000-0000-0000-0000-000000000001';

BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  '{"role":"service_role"}',
  true
);
SELECT public.engine_tick(
  (SELECT initial_snapshot FROM bot_test_snapshots),
  '84000000-0000-0000-0000-000000000008'
);
COMMIT;

DO $assert_bot_pauses_without_capital$
BEGIN
  IF (SELECT state FROM public.bot_accounts
      WHERE user_id = '83000000-0000-0000-0000-000000000001') <> 'paused'
     OR (SELECT pause_reason FROM public.bot_accounts
         WHERE user_id = '83000000-0000-0000-0000-000000000001')
        <> 'Trading capital exhausted'
     OR (SELECT balance FROM public.trading_accounts
         WHERE user_id = '83000000-0000-0000-0000-000000000001') <> 0
     OR (SELECT count(*) FROM public.bot_trades
         WHERE user_id = '83000000-0000-0000-0000-000000000001') <> 2
     OR (SELECT count(*) FROM public.bot_trade_events
         WHERE user_id = '83000000-0000-0000-0000-000000000001'
           AND event_kind = 'trade_opened') <> 2 THEN
    RAISE EXCEPTION 'Bot opened positions after trading capital was exhausted';
  END IF;
END;
$assert_bot_pauses_without_capital$;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '83000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"83000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);
DO $assert_cannot_restart_without_capital$
DECLARE
  v_error text;
BEGIN
  BEGIN
    PERFORM public.set_bot_state(
      'start',
      '84000000-0000-0000-0000-000000000009'
    );
    RAISE EXCEPTION 'Bot unexpectedly started without trading capital';
  EXCEPTION
    WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS v_error = MESSAGE_TEXT;
      IF v_error <> 'Trading capital is exhausted. An administrator must approve a new allocation before starting the bot.' THEN
        RAISE;
      END IF;
  END;
END;
$assert_cannot_restart_without_capital$;
COMMIT;

INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES (
  '83000000-0000-0000-0000-000000000002',
  'bot-engine-low-balance@example.test',
  '{"selected_plan":"free"}'::jsonb
);
UPDATE public.subscription_accounts
SET current_plan = 'pro',
    approved_at = now(),
    expires_at = now() + interval '1 month'
WHERE user_id = '83000000-0000-0000-0000-000000000002';
UPDATE public.trading_accounts
SET balance = 10,
    highest_capital_allocation = 55
WHERE user_id = '83000000-0000-0000-0000-000000000002';
UPDATE public.bot_accounts
SET state = 'running',
    allocated_capital = 55,
    current_equity = 10
WHERE user_id = '83000000-0000-0000-0000-000000000002';

BEGIN;
SET LOCAL ROLE service_role;
SELECT set_config(
  'request.jwt.claims',
  '{"role":"service_role"}',
  true
);
SELECT public.engine_tick(
  (SELECT initial_snapshot FROM bot_test_snapshots),
  '84000000-0000-0000-0000-000000000010'
);
COMMIT;

DO $assert_bot_caps_position_to_balance$
BEGIN
  IF (SELECT count(*) FROM public.bot_trades
      WHERE user_id = '83000000-0000-0000-0000-000000000002'
        AND status = 'open') <> 1
     OR (SELECT max(notional_value) FROM public.bot_trades
         WHERE user_id = '83000000-0000-0000-0000-000000000002') > 10 THEN
    RAISE EXCEPTION 'Bot position exceeded the available trading balance';
  END IF;
END;
$assert_bot_caps_position_to_balance$;

SELECT 'Bot strategy, controls, entry, exit, risk, capital isolation, and accounting assertions passed.' AS result;
