BEGIN;

CREATE OR REPLACE FUNCTION public.request_subscription_wallet_change(
  p_plan_key text,
  p_idempotency_key uuid,
  p_asset text,
  p_network text,
  p_destination_address text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_address text;
  v_request public.subscription_requests%ROWTYPE;
  v_result jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_idempotency_key IS NULL
     OR p_asset IS NULL
     OR p_network IS NULL
     OR p_destination_address IS NULL
     OR length(p_destination_address) NOT BETWEEN 8 AND 512
     OR p_destination_address <> btrim(p_destination_address) THEN
    RAISE EXCEPTION 'Select a configured cryptocurrency wallet.';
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
    RAISE EXCEPTION 'Select a supported cryptocurrency and network.';
  END IF;

  v_result := public.request_subscription_change(
    p_plan_key,
    p_idempotency_key
  );
  SELECT * INTO v_request
  FROM public.subscription_requests
  WHERE request_id = (v_result ->> 'request_id')::uuid
    AND user_id = v_actor
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The subscription request could not be found.';
  END IF;

  IF v_request.details ? 'payment_asset' THEN
    IF v_request.details ->> 'payment_asset' IS DISTINCT FROM p_asset
       OR v_request.details ->> 'payment_network' IS DISTINCT FROM p_network
       OR v_request.details ->> 'destination_address'
         IS DISTINCT FROM p_destination_address THEN
      RAISE EXCEPTION
        'The request ID was already used with a different cryptocurrency wallet.';
    END IF;
    RETURN v_result || jsonb_build_object(
      'wallet_selection_status', 'selected'
    );
  END IF;
  IF v_request.status <> 'pending' THEN
    RAISE EXCEPTION
      'The subscription request has already been reviewed.';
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
  LIMIT 1
  FOR SHARE;

  IF v_address IS NULL OR v_address <> p_destination_address THEN
    RAISE EXCEPTION
      'The selected deposit wallet changed. Cancel and reopen checkout to load the updated address.';
  END IF;

  UPDATE public.subscription_requests
  SET details = details || jsonb_build_object(
    'payment_method', 'crypto_transfer',
    'payment_asset', p_asset,
    'payment_network', p_network,
    'destination_address', p_destination_address,
    'wallet_selection_status', 'selected',
    'wallet_selected_at', clock_timestamp()
  )
  WHERE request_id = v_request.request_id
    AND user_id = v_actor;

  RETURN v_result || jsonb_build_object(
    'wallet_selection_status', 'selected'
  );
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
      'requested_at', request.requested_at,
      'details', jsonb_strip_nulls(jsonb_build_object(
        'payment_method', request.details -> 'payment_method',
        'payment_name', request.details -> 'payment_name',
        'payment_reference', request.details -> 'payment_reference',
        'payment_asset', request.details -> 'payment_asset',
        'payment_network', request.details -> 'payment_network',
        'destination_address', request.details -> 'destination_address',
        'payment_status', request.details -> 'payment_status',
        'wallet_selection_status', request.details -> 'wallet_selection_status',
        'payment_submitted_at', request.details -> 'payment_submitted_at',
        'wallet_selected_at', request.details -> 'wallet_selected_at'
      ))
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

ALTER FUNCTION public.request_subscription_wallet_change(
  text, uuid, text, text, text
) OWNER TO postgres;
ALTER FUNCTION public.get_admin_subscription_requests() OWNER TO postgres;

REVOKE ALL ON FUNCTION public.request_subscription_wallet_change(
  text, uuid, text, text, text
) FROM PUBLIC, anon, service_role;
REVOKE ALL ON FUNCTION public.get_admin_subscription_requests()
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.request_subscription_wallet_change(
  text, uuid, text, text, text
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_subscription_requests()
  TO authenticated;

COMMIT;
