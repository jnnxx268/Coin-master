BEGIN;

DO $subscription_preflight$
BEGIN
  IF to_regclass('auth.users') IS NULL
     OR to_regclass('public.notifications') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('auth.jwt()') IS NULL THEN
    RAISE EXCEPTION
      'Apply the existing Supabase authentication and notification migrations first';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'auth'
      AND table_name = 'users'
      AND column_name = 'raw_user_meta_data'
      AND udt_name = 'jsonb'
  ) THEN
    RAISE EXCEPTION 'Supabase auth user metadata is required';
  END IF;
END;
$subscription_preflight$;

CREATE TABLE public.user_account_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  first_name text,
  last_name text,
  username text,
  date_of_birth date,
  country_code text,
  preferred_language text NOT NULL DEFAULT 'English',
  currency_code text NOT NULL DEFAULT 'USD',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_account_profiles_first_name_valid
    CHECK (first_name IS NULL OR length(btrim(first_name)) BETWEEN 1 AND 80),
  CONSTRAINT user_account_profiles_last_name_valid
    CHECK (last_name IS NULL OR length(btrim(last_name)) BETWEEN 1 AND 80),
  CONSTRAINT user_account_profiles_username_valid
    CHECK (username IS NULL OR username ~ '^[A-Za-z0-9_]{3,30}$'),
  CONSTRAINT user_account_profiles_country_valid
    CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$'),
  CONSTRAINT user_account_profiles_language_valid
    CHECK (preferred_language IN ('English', 'French', 'Spanish', 'Portuguese', 'German')),
  CONSTRAINT user_account_profiles_currency_valid
    CHECK (currency_code ~ '^[A-Z]{3}$')
);
CREATE UNIQUE INDEX user_account_profiles_username_ci_unique
  ON public.user_account_profiles (lower(username))
  WHERE username IS NOT NULL;

CREATE TABLE public.subscription_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  current_plan text NOT NULL DEFAULT 'free'
    CHECK (current_plan IN ('free', 'starter', 'pro', 'advanced')),
  approved_at timestamptz,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (current_plan = 'free' AND expires_at IS NULL)
    OR current_plan <> 'free'
  )
);

CREATE TABLE public.trading_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  balance numeric(18, 2) NOT NULL DEFAULT 5 CHECK (balance >= 0),
  highest_capital_allocation numeric(18, 2) NOT NULL DEFAULT 5
    CHECK (highest_capital_allocation >= 5),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.trading_capital_reserve (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  balance numeric(18, 2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.trading_capital_reserve (singleton, balance)
VALUES (true, 0);

CREATE TABLE public.subscription_requests (
  request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key uuid NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_kind text NOT NULL
    CHECK (request_kind IN ('upgrade', 'renewal', 'downgrade')),
  requested_plan text NOT NULL
    CHECK (requested_plan IN ('free', 'starter', 'pro', 'advanced')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES auth.users(id),
  decided_at timestamptz,
  decision_reason text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  CHECK (
    (status = 'pending' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status <> 'pending' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX subscription_requests_one_pending_per_user
  ON public.subscription_requests (user_id)
  WHERE status = 'pending';
CREATE INDEX subscription_requests_status_created_idx
  ON public.subscription_requests (status, requested_at DESC, request_id DESC);

CREATE TABLE public.subscription_action_events (
  action_id uuid PRIMARY KEY,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id),
  action_kind text NOT NULL,
  target_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.trading_capital_ledger (
  entry_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action_id uuid NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid REFERENCES public.subscription_requests(request_id),
  entry_type text NOT NULL
    CHECK (entry_type IN ('free_tier_grant', 'plan_upgrade_allocation')),
  amount_delta numeric(18, 2) NOT NULL CHECK (amount_delta > 0),
  balance_after numeric(18, 2) NOT NULL CHECK (balance_after >= 0),
  actor_user_id uuid REFERENCES auth.users(id),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trading_capital_ledger_user_created_idx
  ON public.trading_capital_ledger (user_id, created_at DESC, entry_id DESC);

CREATE TABLE public.trading_capital_reserve_ledger (
  action_id uuid PRIMARY KEY,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id),
  amount_delta numeric(18, 2) NOT NULL CHECK (amount_delta > 0),
  balance_after numeric(18, 2) NOT NULL CHECK (balance_after >= 0),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_account_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trading_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trading_capital_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trading_capital_reserve ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trading_capital_reserve_ledger ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_account_profiles_select_own
  ON public.user_account_profiles
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY subscription_accounts_select_own
  ON public.subscription_accounts
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY subscription_requests_select_own
  ON public.subscription_requests
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY trading_accounts_select_own
  ON public.trading_accounts
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY trading_capital_ledger_select_own
  ON public.trading_capital_ledger
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

REVOKE ALL ON TABLE
  public.user_account_profiles,
  public.subscription_accounts,
  public.subscription_requests,
  public.trading_accounts,
  public.trading_capital_ledger,
  public.trading_capital_reserve,
  public.trading_capital_reserve_ledger
FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE
  public.user_account_profiles,
  public.subscription_accounts,
  public.subscription_requests,
  public.trading_accounts,
  public.trading_capital_ledger
TO authenticated;

INSERT INTO public.user_account_profiles (
  user_id,
  country_code,
  preferred_language,
  currency_code
)
SELECT
  account.id,
  CASE
    WHEN upper(account.raw_user_meta_data ->> 'country_code') ~ '^[A-Z]{2}$'
      THEN upper(account.raw_user_meta_data ->> 'country_code')
    ELSE NULL
  END,
  CASE
    WHEN account.raw_user_meta_data ->> 'preferred_language'
      IN ('English', 'French', 'Spanish', 'Portuguese', 'German')
      THEN account.raw_user_meta_data ->> 'preferred_language'
    ELSE 'English'
  END,
  CASE
    WHEN upper(account.raw_user_meta_data ->> 'currency_code') ~ '^[A-Z]{3}$'
      THEN upper(account.raw_user_meta_data ->> 'currency_code')
    ELSE 'USD'
  END
FROM auth.users AS account
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.subscription_accounts (user_id)
SELECT account.id
FROM auth.users AS account
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.trading_accounts (user_id)
SELECT account.id
FROM auth.users AS account
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.trading_capital_ledger (
  action_id, user_id, entry_type, amount_delta, balance_after, details
)
SELECT
  gen_random_uuid(),
  account.user_id,
  'free_tier_grant',
  5,
  account.balance,
  jsonb_build_object('source', 'initial_free_plan')
FROM public.trading_accounts AS account
WHERE NOT EXISTS (
  SELECT 1
  FROM public.trading_capital_ledger AS entry
  WHERE entry.user_id = account.user_id
);

CREATE OR REPLACE FUNCTION public.initialize_coinmaster_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_metadata jsonb := COALESCE(NEW.raw_user_meta_data, '{}'::jsonb);
  v_first_name text := btrim(COALESCE(v_metadata ->> 'first_name', ''));
  v_last_name text := btrim(COALESCE(v_metadata ->> 'last_name', ''));
  v_username text := lower(btrim(COALESCE(v_metadata ->> 'username', '')));
  v_dob_text text := v_metadata ->> 'date_of_birth';
  v_country_code text := upper(btrim(COALESCE(v_metadata ->> 'country_code', '')));
  v_language text := COALESCE(v_metadata ->> 'preferred_language', 'English');
  v_currency text := upper(btrim(COALESCE(v_metadata ->> 'currency_code', '')));
  v_selected_plan text := COALESCE(v_metadata ->> 'selected_plan', 'free');
  v_dob date;
  v_request_id uuid;
  v_action_id uuid := gen_random_uuid();
BEGIN
  IF length(v_first_name) NOT BETWEEN 1 AND 80
     OR length(v_last_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'First name and last name are required.';
  END IF;
  IF v_username !~ '^[a-z0-9_]{3,30}$' THEN
    RAISE EXCEPTION 'Username must be 3-30 characters using letters, numbers, or underscores.';
  END IF;
  IF v_dob_text IS NULL OR v_dob_text !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'A valid date of birth is required.';
  END IF;
  v_dob := v_dob_text::date;
  IF v_dob >= current_date THEN
    RAISE EXCEPTION 'Date of birth must be in the past.';
  END IF;
  IF v_country_code !~ '^[A-Z]{2}$' THEN
    RAISE EXCEPTION 'Choose a valid country.';
  END IF;
  IF v_language NOT IN ('English', 'French', 'Spanish', 'Portuguese', 'German') THEN
    RAISE EXCEPTION 'Choose a supported language.';
  END IF;
  IF v_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'Choose a valid currency.';
  END IF;
  IF v_selected_plan NOT IN ('free', 'starter', 'pro', 'advanced') THEN
    v_selected_plan := 'free';
  END IF;

  INSERT INTO public.user_account_profiles (
    user_id, first_name, last_name, username, date_of_birth,
    country_code, preferred_language, currency_code
  )
  VALUES (
    NEW.id, v_first_name, v_last_name, v_username, v_dob,
    v_country_code, v_language, v_currency
  );
  INSERT INTO public.subscription_accounts (user_id)
  VALUES (NEW.id);
  INSERT INTO public.trading_accounts (user_id)
  VALUES (NEW.id);
  INSERT INTO public.trading_capital_ledger (
    action_id, user_id, entry_type, amount_delta, balance_after,
    actor_user_id, details
  )
  VALUES (
    v_action_id, NEW.id, 'free_tier_grant', 5, 5,
    NEW.id, jsonb_build_object('source', 'initial_free_plan')
  );

  IF v_selected_plan <> 'free' THEN
    v_request_id := gen_random_uuid();
    v_action_id := gen_random_uuid();
    INSERT INTO public.subscription_requests (
      request_id, idempotency_key, user_id, request_kind, requested_plan
    )
    VALUES (
      v_request_id, v_action_id, NEW.id, 'upgrade', v_selected_plan
    );
    INSERT INTO public.subscription_action_events (
      action_id, actor_user_id, action_kind, target_id, details
    )
    VALUES (
      v_action_id, NEW.id, 'signup_plan_request', v_request_id,
      jsonb_build_object('requested_plan', v_selected_plan)
    );
  END IF;

  RETURN NEW;
END;
$function$;
ALTER FUNCTION public.initialize_coinmaster_account() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.initialize_coinmaster_account()
  FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS initialize_coinmaster_account_on_signup ON auth.users;
CREATE TRIGGER initialize_coinmaster_account_on_signup
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.initialize_coinmaster_account();

CREATE OR REPLACE FUNCTION public.get_my_account_profile()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_profile public.user_account_profiles%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  SELECT * INTO v_profile
  FROM public.user_account_profiles
  WHERE user_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account profile was not found.';
  END IF;
  RETURN jsonb_build_object(
    'first_name', v_profile.first_name,
    'last_name', v_profile.last_name,
    'username', v_profile.username,
    'date_of_birth', v_profile.date_of_birth,
    'country_code', v_profile.country_code,
    'preferred_language', v_profile.preferred_language,
    'currency_code', v_profile.currency_code
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_account_preferences(
  p_country_code text,
  p_language text,
  p_currency_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_country text := upper(btrim(COALESCE(p_country_code, '')));
  v_currency text := upper(btrim(COALESCE(p_currency_code, '')));
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF v_country !~ '^[A-Z]{2}$'
     OR p_language NOT IN ('English', 'French', 'Spanish', 'Portuguese', 'German')
     OR v_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'Choose a valid country, supported language, and currency.';
  END IF;

  UPDATE public.user_account_profiles
  SET country_code = v_country,
      preferred_language = p_language,
      currency_code = v_currency,
      updated_at = clock_timestamp()
  WHERE user_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account profile was not found.';
  END IF;

  RETURN jsonb_build_object(
    'country_code', v_country,
    'preferred_language', p_language,
    'currency_code', v_currency
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_subscription_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_subscription public.subscription_accounts%ROWTYPE;
  v_trading_account public.trading_accounts%ROWTYPE;
  v_effective_plan text;
  v_pending_request jsonb;
  v_requests jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  SELECT * INTO v_subscription
  FROM public.subscription_accounts
  WHERE user_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription account was not found.';
  END IF;
  SELECT * INTO v_trading_account
  FROM public.trading_accounts
  WHERE user_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trading account was not found.';
  END IF;

  v_effective_plan := CASE
    WHEN v_subscription.current_plan <> 'free'
      AND v_subscription.expires_at <= statement_timestamp()
      THEN 'free'
    ELSE v_subscription.current_plan
  END;
  SELECT to_jsonb(request)
  INTO v_pending_request
  FROM public.subscription_requests AS request
  WHERE request.user_id = v_actor
    AND request.status = 'pending'
  ORDER BY request.requested_at DESC
  LIMIT 1;
  SELECT COALESCE(jsonb_agg(to_jsonb(request) ORDER BY request.requested_at DESC), '[]'::jsonb)
  INTO v_requests
  FROM (
    SELECT *
    FROM public.subscription_requests
    WHERE user_id = v_actor
    ORDER BY requested_at DESC
    LIMIT 20
  ) AS request;

  RETURN jsonb_build_object(
    'current_plan', v_subscription.current_plan,
    'effective_plan', v_effective_plan,
    'approved_at', v_subscription.approved_at,
    'expires_at', v_subscription.expires_at,
    'trading_balance', v_trading_account.balance,
    'highest_capital_allocation', v_trading_account.highest_capital_allocation,
    'pending_request', v_pending_request,
    'requests', v_requests
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_subscription_change(
  p_plan_key text,
  p_idempotency_key uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_subscription public.subscription_accounts%ROWTYPE;
  v_existing public.subscription_requests%ROWTYPE;
  v_request public.subscription_requests%ROWTYPE;
  v_effective_plan text;
  v_current_rank integer;
  v_requested_rank integer;
  v_request_kind text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_idempotency_key IS NULL
     OR p_plan_key IS NULL
     OR p_plan_key NOT IN ('free', 'starter', 'pro', 'advanced') THEN
    RAISE EXCEPTION 'A supported plan and request ID are required.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    71623,
    pg_catalog.hashtext(p_idempotency_key::text)
  );
  SELECT * INTO v_existing
  FROM public.subscription_requests
  WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.user_id <> v_actor
       OR v_existing.requested_plan <> p_plan_key THEN
      RAISE EXCEPTION 'Request ID was already used with different details.';
    END IF;
    RETURN jsonb_build_object(
      'request_id', v_existing.request_id,
      'status', v_existing.status,
      'request_kind', v_existing.request_kind,
      'requested_plan', v_existing.requested_plan
    );
  END IF;

  SELECT * INTO v_subscription
  FROM public.subscription_accounts
  WHERE user_id = v_actor
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription account was not found.';
  END IF;

  v_effective_plan := CASE
    WHEN v_subscription.current_plan <> 'free'
      AND v_subscription.expires_at <= statement_timestamp()
      THEN 'free'
    ELSE v_subscription.current_plan
  END;
  v_current_rank := CASE v_effective_plan
    WHEN 'free' THEN 0
    WHEN 'starter' THEN 1
    WHEN 'pro' THEN 2
    WHEN 'advanced' THEN 3
  END;
  v_requested_rank := CASE p_plan_key
    WHEN 'free' THEN 0
    WHEN 'starter' THEN 1
    WHEN 'pro' THEN 2
    WHEN 'advanced' THEN 3
  END;
  IF p_plan_key = v_subscription.current_plan
     AND p_plan_key <> 'free' THEN
    v_request_kind := 'renewal';
  ELSIF p_plan_key = v_effective_plan THEN
    IF p_plan_key = 'free' THEN
      RAISE EXCEPTION 'The Free plan does not require renewal.';
    END IF;
  ELSIF v_requested_rank > v_current_rank THEN
    v_request_kind := 'upgrade';
  ELSE
    v_request_kind := 'downgrade';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.subscription_requests
    WHERE user_id = v_actor AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'A subscription request is already awaiting review.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.subscription_action_events
    WHERE action_id = p_idempotency_key
  ) THEN
    RAISE EXCEPTION 'Request ID was already used.';
  END IF;

  INSERT INTO public.subscription_requests (
    idempotency_key, user_id, request_kind, requested_plan
  )
  VALUES (p_idempotency_key, v_actor, v_request_kind, p_plan_key)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING * INTO v_request;
  IF NOT FOUND THEN
    SELECT * INTO v_existing
    FROM public.subscription_requests
    WHERE idempotency_key = p_idempotency_key;
    IF v_existing.user_id <> v_actor
       OR v_existing.requested_plan <> p_plan_key THEN
      RAISE EXCEPTION 'Request ID was already used with different details.';
    END IF;
    RETURN jsonb_build_object(
      'request_id', v_existing.request_id,
      'status', v_existing.status,
      'request_kind', v_existing.request_kind,
      'requested_plan', v_existing.requested_plan
    );
  END IF;

  INSERT INTO public.subscription_action_events (
    action_id, actor_user_id, action_kind, target_id, details
  )
  VALUES (
    p_idempotency_key, v_actor, 'request_created', v_request.request_id,
    jsonb_build_object(
      'request_kind', v_request_kind,
      'requested_plan', p_plan_key
    )
  );
  INSERT INTO public.notifications (user_id, title, message)
  VALUES (
    v_actor,
    'Subscription request received',
    'Your subscription request is awaiting administrator review.'
  );

  RETURN jsonb_build_object(
    'request_id', v_request.request_id,
    'status', v_request.status,
    'request_kind', v_request.request_kind,
    'requested_plan', v_request.requested_plan
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_subscription_change(
  p_plan_key text,
  p_idempotency_key uuid,
  p_payment_method text,
  p_payment_name text,
  p_payment_reference text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_method text := btrim(COALESCE(p_payment_method, ''));
  v_name text := btrim(COALESCE(p_payment_name, ''));
  v_reference text := btrim(COALESCE(p_payment_reference, ''));
  v_result jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF v_method NOT IN ('bank_transfer', 'card', 'crypto_transfer')
     OR v_name = ''
     OR length(v_name) > 120
     OR v_reference = ''
     OR length(v_reference) > 180 THEN
    RAISE EXCEPTION 'A valid payment method, payer name, and payment reference are required.';
  END IF;

  v_result := public.request_subscription_change(
    p_plan_key,
    p_idempotency_key
  );

  UPDATE public.subscription_requests
  SET details = details || jsonb_build_object(
    'payment_method', v_method,
    'payment_name', v_name,
    'payment_reference', v_reference,
    'payment_status', 'submitted',
    'payment_submitted_at', clock_timestamp()
  )
  WHERE request_id = (v_result ->> 'request_id')::uuid
    AND user_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The subscription payment could not be attached to the request.';
  END IF;

  v_result := v_result || jsonb_build_object(
    'payment_status', 'submitted'
  );
  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_subscription_requests()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_requests jsonb;
  v_reserve numeric;
BEGIN
  IF v_actor IS NULL
     OR COALESCE(auth.jwt() -> 'app_metadata' ->> 'admin', 'false') <> 'true' THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'request_id', request.request_id,
      'user_id', request.user_id,
      'email', account.email,
      'username', profile.username,
      'request_kind', request.request_kind,
      'requested_plan', request.requested_plan,
      'current_plan', subscription.current_plan,
      'status', request.status,
      'requested_at', request.requested_at
    )
    ORDER BY request.requested_at ASC
  ), '[]'::jsonb)
  INTO v_requests
  FROM public.subscription_requests AS request
  JOIN auth.users AS account ON account.id = request.user_id
  LEFT JOIN public.user_account_profiles AS profile
    ON profile.user_id = request.user_id
  LEFT JOIN public.subscription_accounts AS subscription
    ON subscription.user_id = request.user_id
  WHERE request.status = 'pending';

  SELECT balance INTO v_reserve
  FROM public.trading_capital_reserve
  WHERE singleton;
  RETURN jsonb_build_object(
    'requests', v_requests,
    'reserve_balance', v_reserve
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fund_trading_capital_reserve(
  p_amount numeric,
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
  v_existing public.subscription_action_events%ROWTYPE;
  v_balance numeric(18, 2);
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF v_actor IS NULL
     OR COALESCE(auth.jwt() -> 'app_metadata' ->> 'admin', 'false') <> 'true' THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;
  IF p_action_id IS NULL
     OR p_amount IS NULL
     OR p_amount::text IN ('NaN', 'Infinity', '-Infinity')
     OR p_amount <= 0
     OR p_amount <> round(p_amount, 2)
     OR length(v_reason) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Enter a positive amount and a reason.';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    71623,
    pg_catalog.hashtext(p_action_id::text)
  );
  SELECT * INTO v_existing
  FROM public.subscription_action_events
  WHERE action_id = p_action_id;
  IF FOUND THEN
    IF v_existing.actor_user_id <> v_actor
       OR v_existing.action_kind <> 'reserve_funded'
       OR (v_existing.details ->> 'amount')::numeric IS DISTINCT FROM p_amount
       OR v_existing.details ->> 'reason' <> v_reason THEN
      RAISE EXCEPTION 'Action ID was already used.';
    END IF;
    RETURN jsonb_build_object(
      'success', true,
      'balance', (v_existing.details ->> 'balance_after')::numeric
    );
  END IF;

  UPDATE public.trading_capital_reserve
  SET balance = balance + p_amount,
      updated_at = clock_timestamp()
  WHERE singleton
  RETURNING balance INTO v_balance;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trading capital reserve is unavailable.';
  END IF;
  INSERT INTO public.subscription_action_events (
    action_id, actor_user_id, action_kind, details
  )
  VALUES (
    p_action_id, v_actor, 'reserve_funded',
    jsonb_build_object(
      'amount', p_amount,
      'reason', v_reason,
      'balance_after', v_balance
    )
  );
  INSERT INTO public.trading_capital_reserve_ledger (
    action_id, actor_user_id, amount_delta, balance_after, reason
  )
  VALUES (p_action_id, v_actor, p_amount, v_balance, v_reason);

  RETURN jsonb_build_object('success', true, 'balance', v_balance);
END;
$function$;

CREATE OR REPLACE FUNCTION public.review_subscription_request(
  p_request_id uuid,
  p_decision text,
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
  v_existing public.subscription_action_events%ROWTYPE;
  v_request public.subscription_requests%ROWTYPE;
  v_subscription public.subscription_accounts%ROWTYPE;
  v_trading_account public.trading_accounts%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_now timestamptz := clock_timestamp();
  v_effective_plan text;
  v_target_capital numeric(18, 2);
  v_allocation numeric(18, 2);
  v_reserve_balance numeric(18, 2);
  v_updated_reserve numeric(18, 2);
  v_updated_balance numeric(18, 2);
  v_expires_at timestamptz;
  v_action_details jsonb;
BEGIN
  IF v_actor IS NULL
     OR COALESCE(auth.jwt() -> 'app_metadata' ->> 'admin', 'false') <> 'true' THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;
  IF p_request_id IS NULL
     OR p_action_id IS NULL
     OR p_decision IS NULL
     OR p_decision NOT IN ('approve', 'reject')
     OR (p_decision = 'reject' AND length(v_reason) NOT BETWEEN 1 AND 1000)
     OR (p_decision = 'approve' AND length(v_reason) > 1000) THEN
    RAISE EXCEPTION 'A valid decision and action ID are required.';
  END IF;
  v_action_details := jsonb_build_object(
    'decision', p_decision,
    'reason', v_reason
  );

  PERFORM pg_catalog.pg_advisory_xact_lock(
    71623,
    pg_catalog.hashtext(p_action_id::text)
  );
  SELECT * INTO v_existing
  FROM public.subscription_action_events
  WHERE action_id = p_action_id;
  IF FOUND THEN
    IF v_existing.actor_user_id <> v_actor
       OR v_existing.action_kind <> 'request_reviewed'
       OR v_existing.target_id <> p_request_id
       OR v_existing.details -> 'decision' <> to_jsonb(p_decision)
       OR v_existing.details -> 'reason' <> to_jsonb(v_reason) THEN
      RAISE EXCEPTION 'Action ID was already used.';
    END IF;
    RETURN jsonb_build_object(
      'request_id', p_request_id,
      'status', v_existing.details ->> 'status',
      'allocated_amount', COALESCE(
        (v_existing.details ->> 'allocated_amount')::numeric, 0
      )
    );
  END IF;

  SELECT * INTO v_request
  FROM public.subscription_requests
  WHERE request_id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription request was not found.';
  END IF;
  IF v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending subscription requests can be reviewed.';
  END IF;
  SELECT * INTO v_subscription
  FROM public.subscription_accounts
  WHERE user_id = v_request.user_id
  FOR UPDATE;
  SELECT * INTO v_trading_account
  FROM public.trading_accounts
  WHERE user_id = v_request.user_id
  FOR UPDATE;
  IF v_subscription.user_id IS NULL OR v_trading_account.user_id IS NULL THEN
    RAISE EXCEPTION 'The subscription or trading account is missing.';
  END IF;

  v_effective_plan := CASE
    WHEN v_subscription.current_plan <> 'free'
      AND v_subscription.expires_at <= v_now
      THEN 'free'
    ELSE v_subscription.current_plan
  END;
  v_target_capital := CASE v_request.requested_plan
    WHEN 'free' THEN 5
    WHEN 'starter' THEN 20
    WHEN 'pro' THEN 55
    WHEN 'advanced' THEN 180
  END;
  v_allocation := 0;
  v_expires_at := NULL;

  IF p_decision = 'approve' THEN
    IF v_request.request_kind = 'renewal' THEN
      IF v_request.requested_plan <> v_subscription.current_plan
         OR v_request.requested_plan = 'free' THEN
        RAISE EXCEPTION 'The request no longer matches the current subscription.';
      END IF;
      v_expires_at := GREATEST(
        COALESCE(v_subscription.expires_at, v_now),
        v_now
      ) + interval '1 month';
      UPDATE public.subscription_accounts
      SET approved_at = v_now,
          expires_at = v_expires_at,
          updated_at = v_now
      WHERE user_id = v_request.user_id;
    ELSIF v_request.request_kind = 'upgrade' THEN
      v_allocation := GREATEST(
        v_target_capital - v_trading_account.highest_capital_allocation,
        0
      );
      IF v_allocation > 0 THEN
        UPDATE public.trading_capital_reserve
        SET balance = balance - v_allocation,
            updated_at = v_now
        WHERE singleton AND balance >= v_allocation
        RETURNING balance INTO v_updated_reserve;
        IF NOT FOUND THEN
          SELECT balance INTO v_reserve_balance
          FROM public.trading_capital_reserve
          WHERE singleton;
          RAISE EXCEPTION
            'Insufficient reserved virtual trading capital. Available: %, required: %.',
            COALESCE(v_reserve_balance, 0),
            v_allocation;
        END IF;

        UPDATE public.trading_accounts
        SET balance = balance + v_allocation,
            highest_capital_allocation =
              GREATEST(highest_capital_allocation, v_target_capital),
            updated_at = v_now
        WHERE user_id = v_request.user_id
        RETURNING balance INTO v_updated_balance;
      ELSE
        v_updated_balance := v_trading_account.balance;
      END IF;
      v_expires_at := v_now + interval '1 month';
      UPDATE public.subscription_accounts
      SET current_plan = v_request.requested_plan,
          approved_at = v_now,
          expires_at = v_expires_at,
          updated_at = v_now
      WHERE user_id = v_request.user_id;
      IF v_allocation > 0 THEN
        INSERT INTO public.trading_capital_ledger (
          action_id, user_id, request_id, entry_type, amount_delta,
          balance_after, actor_user_id, details
        )
        VALUES (
          p_action_id, v_request.user_id, v_request.request_id,
          'plan_upgrade_allocation', v_allocation, v_updated_balance,
          v_actor, jsonb_build_object(
            'plan', v_request.requested_plan,
            'highest_capital_before', v_trading_account.highest_capital_allocation,
            'capital_target', v_target_capital,
            'reserve_balance_after', v_updated_reserve
          )
        );
        INSERT INTO public.trading_capital_reserve_ledger (
          action_id, actor_user_id, amount_delta, balance_after, reason
        )
        VALUES (
          p_action_id, v_actor, v_allocation, v_updated_reserve,
          'Subscription request allocation'
        );
      END IF;
    ELSE
      IF v_request.requested_plan = v_effective_plan THEN
        RAISE EXCEPTION 'A downgrade must select a lower plan.';
      END IF;
      v_expires_at := CASE
        WHEN v_request.requested_plan = 'free' THEN NULL
        ELSE v_now + interval '1 month'
      END;
      UPDATE public.subscription_accounts
      SET current_plan = v_request.requested_plan,
          approved_at = CASE
            WHEN v_request.requested_plan = 'free' THEN NULL
            ELSE v_now
          END,
          expires_at = v_expires_at,
          updated_at = v_now
      WHERE user_id = v_request.user_id;
    END IF;
  END IF;

  UPDATE public.subscription_requests
  SET status = CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
      decided_by = v_actor,
      decided_at = v_now,
      decision_reason = NULLIF(v_reason, ''),
      details = details || jsonb_build_object(
        'allocated_amount', v_allocation,
        'expires_at', v_expires_at
      )
  WHERE request_id = v_request.request_id;
  INSERT INTO public.subscription_action_events (
    action_id, actor_user_id, action_kind, target_id, details
  )
  VALUES (
    p_action_id, v_actor, 'request_reviewed', v_request.request_id,
    v_action_details || jsonb_build_object(
      'status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
      'allocated_amount', v_allocation
    )
  );
  INSERT INTO public.notifications (user_id, title, message)
  VALUES (
    v_request.user_id,
    CASE WHEN p_decision = 'approve'
      THEN 'Subscription approved'
      ELSE 'Subscription request declined'
    END,
    CASE WHEN p_decision = 'approve'
      THEN 'Your subscription request was approved.'
      ELSE 'Your subscription request was declined.'
    END
  );

  RETURN jsonb_build_object(
    'request_id', v_request.request_id,
    'status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
    'allocated_amount', v_allocation,
    'expires_at', v_expires_at
  );
END;
$function$;

ALTER FUNCTION public.get_my_account_profile() OWNER TO postgres;
ALTER FUNCTION public.save_account_preferences(text, text, text) OWNER TO postgres;
ALTER FUNCTION public.get_my_subscription_status() OWNER TO postgres;
ALTER FUNCTION public.request_subscription_change(text, uuid) OWNER TO postgres;
ALTER FUNCTION public.request_subscription_change(text, uuid, text, text, text) OWNER TO postgres;
ALTER FUNCTION public.get_admin_subscription_requests() OWNER TO postgres;
ALTER FUNCTION public.fund_trading_capital_reserve(numeric, text, uuid) OWNER TO postgres;
ALTER FUNCTION public.review_subscription_request(uuid, text, text, uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.get_my_account_profile()
  FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.save_account_preferences(text, text, text)
  FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.get_my_subscription_status()
  FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.request_subscription_change(text, uuid)
  FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.request_subscription_change(text, uuid, text, text, text)
  FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.get_admin_subscription_requests()
  FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.fund_trading_capital_reserve(numeric, text, uuid)
  FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.review_subscription_request(uuid, text, text, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_account_profile(),
  public.save_account_preferences(text, text, text),
  public.get_my_subscription_status(),
  public.request_subscription_change(text, uuid),
  public.request_subscription_change(text, uuid, text, text, text),
  public.get_admin_subscription_requests(),
  public.fund_trading_capital_reserve(numeric, text, uuid),
  public.review_subscription_request(uuid, text, text, uuid)
TO authenticated;

COMMIT;
