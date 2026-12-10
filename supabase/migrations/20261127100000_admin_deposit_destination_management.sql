BEGIN;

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

COMMIT;
