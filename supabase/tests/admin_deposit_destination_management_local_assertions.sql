\set ON_ERROR_STOP on

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);

DO $assert_admin_destination_upserts$
DECLARE
  v_original_id uuid;
  v_updated_id uuid;
BEGIN
  PERFORM public.manage_internal_deposit_destination(
    'BTC', 'Bitcoin', 'btc-bitcoin-test-address-12345', true
  );
  PERFORM public.manage_internal_deposit_destination(
    'ETH', 'Ethereum (ERC20)', 'eth-erc20-test-address-12345', true
  );
  PERFORM public.manage_internal_deposit_destination(
    'USDT', 'TRON (TRC20)', 'usdt-tron-test-address-12345', true
  );
  PERFORM public.manage_internal_deposit_destination(
    'USDC', 'Ethereum (ERC20)', 'usdc-erc20-test-address-12345', true
  );
  PERFORM public.manage_internal_deposit_destination(
    'LTC', 'Litecoin', 'ltc-litecoin-test-address-12345', true
  );
  PERFORM public.manage_internal_deposit_destination(
    'BNB', 'BNB Smart Chain (BEP20)', 'bnb-bep20-test-address-12345', true
  );
  PERFORM public.manage_internal_deposit_destination(
    'SOL', 'Solana', 'sol-solana-test-address-12345', true
  );

  v_original_id := public.manage_internal_deposit_destination(
    'BTC', 'Bitcoin', 'btc-bitcoin-updated-address-54321', true
  );
  v_updated_id := public.manage_internal_deposit_destination(
    'BTC', 'Bitcoin', 'btc-bitcoin-updated-address-54321', true
  );

  IF v_original_id IS DISTINCT FROM v_updated_id THEN
    RAISE EXCEPTION
      'Destination management did not update the existing global row safely';
  END IF;

  BEGIN
    PERFORM public.manage_internal_deposit_destination(
      'ETH', 'Solana', 'unsupported-pair-address-12345', true
    );
    RAISE EXCEPTION 'Unsupported asset/network pair was accepted';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <>
        'Unsupported asset/network combination or invalid destination.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.manage_internal_deposit_destination(
      'USDT', 'Ethereum (ERC20)', 'usdt-erc20-test-address-12345', true
    );
    RAISE EXCEPTION 'USDT/ERC20 destination was accepted';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <>
        'Unsupported asset/network combination or invalid destination.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.manage_internal_deposit_destination(
      'USDC', 'Solana', 'usdc-solana-test-address-12345', true
    );
    RAISE EXCEPTION 'USDC/Solana destination was accepted';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <>
        'Unsupported asset/network combination or invalid destination.' THEN
        RAISE;
      END IF;
  END;
END;
$assert_admin_destination_upserts$;

RESET ROLE;
DO $assert_duplicate_destination_count$
BEGIN
  IF (SELECT count(*)
      FROM public.deposit_destinations
      WHERE user_id IS NULL
        AND asset = 'BTC'
        AND network = 'Bitcoin') <> 1 THEN
    RAISE EXCEPTION
      'Destination upsert created duplicate global asset/network rows';
  END IF;
END;
$assert_duplicate_destination_count$;

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '80000000-0000-0000-0000-000000000008',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"80000000-0000-0000-0000-000000000008","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);

DO $assert_non_admin_cannot_manage_destinations$
BEGIN
  BEGIN
    PERFORM public.manage_internal_deposit_destination(
      'BTC', 'Bitcoin', 'unauthorized-test-address-12345', true
    );
    RAISE EXCEPTION 'A non-admin modified a deposit destination';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Admin access required.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    INSERT INTO public.deposit_destinations (
      user_id, asset, network, address, provider, active
    )
    VALUES (
      NULL, 'BTC', 'Bitcoin', 'direct-insert-test-address',
      'unauthorized', true
    );
    RAISE EXCEPTION
      'An authenticated user directly modified deposit_destinations';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  IF has_table_privilege(
       'anon', 'public.deposit_destinations', 'INSERT'
     )
     OR has_table_privilege(
       'authenticated', 'public.deposit_destinations', 'INSERT'
     )
     OR has_table_privilege(
       'authenticated', 'public.deposit_destinations', 'UPDATE'
     )
     OR has_table_privilege(
       'authenticated', 'public.deposit_destinations', 'DELETE'
     )
     OR has_table_privilege(
       'service_role', 'public.deposit_destinations', 'INSERT'
     )
     OR NOT has_function_privilege(
       'authenticated',
       'public.manage_internal_deposit_destination(text,text,text,boolean)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'anon',
       'public.manage_internal_deposit_destination(text,text,text,boolean)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'service_role',
       'public.manage_internal_deposit_destination(text,text,text,boolean)',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION
      'Destination table or management RPC privileges are not least-privilege';
  END IF;
END;
$assert_non_admin_cannot_manage_destinations$;

DO $assert_all_supported_destination_lookups$
DECLARE
  v_expected record;
  v_reference jsonb;
BEGIN
  FOR v_expected IN
    SELECT *
    FROM (VALUES
      ('BTC', 'Bitcoin', 'btc-bitcoin-updated-address-54321'),
      ('ETH', 'Ethereum (ERC20)', 'eth-erc20-test-address-12345'),
      ('USDT', 'TRON (TRC20)', 'usdt-tron-test-address-12345'),
      ('USDC', 'Ethereum (ERC20)', 'usdc-erc20-test-address-12345'),
      ('LTC', 'Litecoin', 'ltc-litecoin-test-address-12345'),
      ('BNB', 'BNB Smart Chain (BEP20)', 'bnb-bep20-test-address-12345'),
      ('SOL', 'Solana', 'sol-solana-test-address-12345')
    ) AS expected(asset, network, address)
  LOOP
    v_reference := public.get_internal_deposit_reference(
      v_expected.asset,
      v_expected.network
    );
    IF v_reference ->> 'asset' <> v_expected.asset
       OR v_reference ->> 'network' <> v_expected.network
       OR v_reference ->> 'address' <> v_expected.address THEN
      RAISE EXCEPTION
        'Reference lookup returned an unexpected full destination for % / %',
        v_expected.asset,
        v_expected.network;
    END IF;
  END LOOP;

  BEGIN
    PERFORM public.get_internal_deposit_reference('ETH', 'Solana');
    RAISE EXCEPTION 'Unsupported asset/network reference was returned';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Select a supported asset and network.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.get_internal_deposit_reference(
      'USDT', 'Ethereum (ERC20)'
    );
    RAISE EXCEPTION 'USDT/ERC20 reference was returned';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Select a supported asset and network.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.get_internal_deposit_reference('USDC', 'Solana');
    RAISE EXCEPTION 'USDC/Solana reference was returned';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Select a supported asset and network.' THEN
        RAISE;
      END IF;
  END;
END;
$assert_all_supported_destination_lookups$;

RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated","app_metadata":{"admin":"true"}}',
  true
);
SELECT public.manage_internal_deposit_destination(
  'LTC', 'Litecoin', 'ltc-litecoin-test-address-12345', false
);
RESET ROLE;
DELETE FROM public.deposit_destinations
WHERE user_id IS NULL
  AND asset = 'BNB'
  AND network = 'BNB Smart Chain (BEP20)';
SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claim.sub',
  '80000000-0000-0000-0000-000000000008',
  true
);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"80000000-0000-0000-0000-000000000008","role":"authenticated","app_metadata":{"admin":"false"}}',
  true
);

DO $assert_missing_and_inactive_destinations$
BEGIN
  BEGIN
    PERFORM public.get_internal_deposit_reference('LTC', 'Litecoin');
    RAISE EXCEPTION 'Inactive destination was returned';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <>
        'No internal deposit reference is configured for this asset and network.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.get_internal_deposit_reference(
      'BNB',
      'BNB Smart Chain (BEP20)'
    );
    RAISE EXCEPTION 'Missing destination lookup unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <>
        'No internal deposit reference is configured for this asset and network.' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.get_internal_deposit_reference('ETH', 'Solana');
    RAISE EXCEPTION 'Unsupported destination lookup unexpectedly succeeded';
  EXCEPTION
    WHEN raise_exception THEN
      IF SQLERRM <> 'Select a supported asset and network.' THEN
        RAISE;
      END IF;
  END;
END;
$assert_missing_and_inactive_destinations$;

RESET ROLE;
ROLLBACK;

DO $assert_destination_rpc_owner_and_acl$
DECLARE
  v_owner name;
BEGIN
  SELECT pg_get_userbyid(procedure.proowner)
  INTO v_owner
  FROM pg_proc AS procedure
  WHERE procedure.oid = to_regprocedure(
    'public.manage_internal_deposit_destination(text,text,text,boolean)'
  );

  IF v_owner IS DISTINCT FROM 'postgres'
     OR NOT has_function_privilege(
       'authenticated',
       'public.manage_internal_deposit_destination(text,text,text,boolean)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'anon',
       'public.manage_internal_deposit_destination(text,text,text,boolean)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'service_role',
       'public.manage_internal_deposit_destination(text,text,text,boolean)',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION
      'Destination RPC owner or explicit execution grants are incorrect';
  END IF;
END;
$assert_destination_rpc_owner_and_acl$;

SELECT 'Local admin deposit destination assertions passed.' AS result;
