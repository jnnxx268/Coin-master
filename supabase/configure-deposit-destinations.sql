-- SQL Editor template for the nine supported global deposit destinations.
-- The two unavailable combinations are intentionally inactive and do not
-- receive invented addresses.
-- Run only in Supabase SQL Editor as the project database owner.
-- This does not initiate, verify, or represent an external transfer.

DO $configure_deposit_destinations$
DECLARE
  v_configurations jsonb := jsonb_build_array(
    jsonb_build_object(
      'asset', 'BTC',
      'network', 'Bitcoin',
      'address', 'bc1qttupqeuza6fe8pypkfa89vzcq7zlveyx0mnt4d',
      'active', true
    ),
    jsonb_build_object(
      'asset', 'ETH',
      'network', 'Ethereum (ERC20)',
      'address', '0x722d318A4a3c3Fc97143482329878C157e8A7345',
      'active', true
    ),
    jsonb_build_object(
      'asset', 'USDT',
      'network', 'TRON (TRC20)',
      'address', 'TRCagRRvPD7DnwhozRatDHm3iWqQpMAStJ',
      'active', true
    ),
    jsonb_build_object(
      'asset', 'USDT',
      'network', 'Ethereum (ERC20)',
      'address', null,
      'active', false
    ),
    jsonb_build_object(
      'asset', 'USDC',
      'network', 'Ethereum (ERC20)',
      'address', '0x722d318A4a3c3Fc97143482329878C157e8A7345',
      'active', true
    ),
    jsonb_build_object(
      'asset', 'USDC',
      'network', 'Solana',
      'address', null,
      'active', false
    ),
    jsonb_build_object(
      'asset', 'LTC',
      'network', 'Litecoin',
      'address', 'LRDoitQLmUmgxfoogNGCgCRhY1Z7FEj5f6',
      'active', true
    ),
    jsonb_build_object(
      'asset', 'BNB',
      'network', 'BNB Smart Chain (BEP20)',
      'address', '0x722d318A4a3c3Fc97143482329878C157e8A7345',
      'active', true
    ),
    jsonb_build_object(
      'asset', 'SOL',
      'network', 'Solana',
      'address', '9qGvfT2RX1zLU1D3ti7An6nGqxkhEckaKGY2cMf2ghqK',
      'active', true
    )
  );
  v_entry jsonb;
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION
      'Run this configuration script as the project database owner.';
  END IF;

  IF jsonb_array_length(v_configurations) <> 9
     OR EXISTS (
       SELECT 1
       FROM jsonb_array_elements(v_configurations) AS entry(value)
       WHERE (entry.value ->> 'active')::boolean
         AND (
           entry.value ->> 'address' IS NULL
          OR entry.value ->> 'address' LIKE 'REPLACE_WITH_%'
          OR length(btrim(entry.value ->> 'address')) NOT BETWEEN 8 AND 512
         )
     )
     OR (
       SELECT count(DISTINCT (
         (entry.value ->> 'asset')
         || chr(31)
         || (entry.value ->> 'network')
       ))
       FROM jsonb_array_elements(v_configurations) AS entry(value)
     ) <> 9
     OR EXISTS (
       SELECT 1
       FROM jsonb_array_elements(v_configurations) AS entry(value)
       WHERE NOT (
         (entry.value ->> 'asset' = 'BTC'
           AND entry.value ->> 'network' = 'Bitcoin')
         OR (entry.value ->> 'asset' = 'ETH'
           AND entry.value ->> 'network' = 'Ethereum (ERC20)')
         OR (entry.value ->> 'asset' = 'USDT'
           AND entry.value ->> 'network' = 'TRON (TRC20)')
         OR (entry.value ->> 'asset' = 'USDT'
           AND entry.value ->> 'network' = 'Ethereum (ERC20)')
         OR (entry.value ->> 'asset' = 'USDC'
           AND entry.value ->> 'network' = 'Ethereum (ERC20)')
         OR (entry.value ->> 'asset' = 'USDC'
           AND entry.value ->> 'network' = 'Solana')
         OR (entry.value ->> 'asset' = 'LTC'
           AND entry.value ->> 'network' = 'Litecoin')
         OR (entry.value ->> 'asset' = 'BNB'
           AND entry.value ->> 'network' = 'BNB Smart Chain (BEP20)')
         OR (entry.value ->> 'asset' = 'SOL'
           AND entry.value ->> 'network' = 'Solana')
       )
     ) THEN
    RAISE EXCEPTION
      'Keep all nine supported asset/network pairs exactly once and provide valid addresses for active destinations.';
  END IF;

  FOR v_entry IN
    SELECT value
    FROM jsonb_array_elements(v_configurations)
  LOOP
    IF (v_entry ->> 'active')::boolean THEN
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
        v_entry ->> 'asset',
        v_entry ->> 'network',
        btrim(v_entry ->> 'address'),
        'CoinMaster internal reference',
        true,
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
        active = true,
        updated_at = clock_timestamp();
    ELSE
      UPDATE public.deposit_destinations
      SET active = false,
          updated_at = clock_timestamp()
      WHERE user_id IS NULL
        AND asset = v_entry ->> 'asset'
        AND network = v_entry ->> 'network';
    END IF;
  END LOOP;
END;
$configure_deposit_destinations$;
