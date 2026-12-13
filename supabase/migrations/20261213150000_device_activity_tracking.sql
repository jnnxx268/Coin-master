BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;

CREATE SEQUENCE public.device_activity_devices_display_number_seq
  AS bigint
  START WITH 1
  INCREMENT BY 1
  NO CYCLE;

CREATE TABLE public.device_activity_devices (
  device_uuid uuid PRIMARY KEY,
  display_number bigint NOT NULL UNIQUE
    DEFAULT nextval('public.device_activity_devices_display_number_seq'),
  device_label text NOT NULL DEFAULT 'Unknown device',
  first_seen_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  last_seen_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  total_visits bigint NOT NULL DEFAULT 0 CHECK (total_visits >= 0),
  CONSTRAINT device_activity_devices_label_valid
    CHECK (
      length(btrim(device_label)) BETWEEN 1 AND 80
      AND device_label !~ '[[:cntrl:]]'
    )
);

ALTER SEQUENCE public.device_activity_devices_display_number_seq
  OWNED BY public.device_activity_devices.display_number;

CREATE TABLE public.device_activity_visits (
  device_uuid uuid NOT NULL
    REFERENCES public.device_activity_devices(device_uuid) ON DELETE CASCADE,
  visit_uuid uuid NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  last_activity_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (device_uuid, visit_uuid),
  CONSTRAINT device_activity_visits_time_valid
    CHECK (last_activity_at >= started_at)
);

CREATE INDEX device_activity_devices_last_seen_idx
  ON public.device_activity_devices (last_seen_at DESC, display_number DESC);
CREATE INDEX device_activity_visits_device_started_idx
  ON public.device_activity_visits (device_uuid, started_at DESC);
CREATE INDEX device_activity_visits_started_idx
  ON public.device_activity_visits (started_at);

ALTER TABLE public.device_activity_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_activity_visits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.device_activity_devices
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.device_activity_visits
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.device_activity_devices_display_number_seq
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_device_activity_visit(
  p_device_uuid uuid,
  p_visit_uuid uuid,
  p_device_label text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_device_number bigint;
  v_inserted_count integer;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_device_uuid IS NULL OR p_visit_uuid IS NULL THEN
    RAISE EXCEPTION 'A device and visit identifier are required.';
  END IF;
  IF p_device_label IS NULL
     OR length(btrim(p_device_label)) NOT BETWEEN 1 AND 80
     OR p_device_label <> btrim(p_device_label)
     OR p_device_label ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'The device label is invalid.';
  END IF;

  INSERT INTO public.device_activity_devices (
    device_uuid,
    device_label,
    first_seen_at,
    last_seen_at
  )
  VALUES (
    p_device_uuid,
    p_device_label,
    v_now,
    v_now
  )
  ON CONFLICT (device_uuid) DO UPDATE
  SET device_label = CASE
        WHEN EXCLUDED.device_label <> 'Unknown device'
          THEN EXCLUDED.device_label
        ELSE public.device_activity_devices.device_label
      END,
      last_seen_at = GREATEST(
        public.device_activity_devices.last_seen_at,
        EXCLUDED.last_seen_at
      )
  RETURNING display_number INTO v_device_number;

  INSERT INTO public.device_activity_visits (
    device_uuid,
    visit_uuid,
    user_id,
    started_at,
    last_activity_at
  )
  VALUES (
    p_device_uuid,
    p_visit_uuid,
    v_actor,
    v_now,
    v_now
  )
  ON CONFLICT (device_uuid, visit_uuid) DO NOTHING;

  GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
  IF v_inserted_count > 0 THEN
    UPDATE public.device_activity_devices
    SET total_visits = total_visits + 1
    WHERE device_uuid = p_device_uuid;
  ELSIF v_actor IS NOT NULL THEN
    UPDATE public.device_activity_visits
    SET user_id = v_actor
    WHERE device_uuid = p_device_uuid
      AND visit_uuid = p_visit_uuid
      AND (user_id IS NULL OR user_id = v_actor);
  END IF;

  RETURN jsonb_build_object(
    'display_id', 'CM-' || lpad(v_device_number::text, 3, '0')
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.touch_device_activity_visit(
  p_device_uuid uuid,
  p_visit_uuid uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_updated boolean := false;
BEGIN
  IF p_device_uuid IS NULL OR p_visit_uuid IS NULL THEN
    RAISE EXCEPTION 'A device and visit identifier are required.';
  END IF;

  UPDATE public.device_activity_visits
  SET last_activity_at = v_now
  WHERE device_uuid = p_device_uuid
    AND visit_uuid = p_visit_uuid
    AND last_activity_at <= v_now - interval '1 minute';

  v_updated := FOUND;
  IF v_updated THEN
    UPDATE public.device_activity_devices
    SET last_seen_at = GREATEST(last_seen_at, v_now)
    WHERE device_uuid = p_device_uuid;
  END IF;

  RETURN v_updated;
END;
$function$;

CREATE OR REPLACE FUNCTION public.link_device_activity_visit(
  p_device_uuid uuid,
  p_visit_uuid uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_device_uuid IS NULL OR p_visit_uuid IS NULL THEN
    RAISE EXCEPTION 'A device and visit identifier are required.';
  END IF;

  UPDATE public.device_activity_visits
  SET user_id = v_actor
  WHERE device_uuid = p_device_uuid
    AND visit_uuid = p_visit_uuid
    AND (user_id IS NULL OR user_id = v_actor);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The device visit was not found or belongs to another account.';
  END IF;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_device_activity(
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 25), 100));
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_total_count bigint;
  v_devices jsonb;
BEGIN
  IF v_actor IS NULL
     OR COALESCE(auth.jwt() -> 'app_metadata' ->> 'admin', 'false') <> 'true' THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;

  SELECT count(*) INTO v_total_count
  FROM public.device_activity_devices;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'device_uuid', device.device_uuid,
      'display_id', 'CM-' || lpad(device.display_number::text, 3, '0'),
      'device_label', device.device_label,
      'first_seen_at', device.first_seen_at,
      'last_seen_at', device.last_seen_at,
      'total_visits', device.total_visits
    )
    ORDER BY device.last_seen_at DESC, device.display_number DESC
  ), '[]'::jsonb)
  INTO v_devices
  FROM (
    SELECT
      device_uuid,
      display_number,
      device_label,
      first_seen_at,
      last_seen_at,
      total_visits
    FROM public.device_activity_devices
    ORDER BY last_seen_at DESC, display_number DESC
    LIMIT v_limit
    OFFSET v_offset
  ) AS device;

  RETURN jsonb_build_object(
    'devices', v_devices,
    'total_count', v_total_count
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_device_visit_history(
  p_device_uuid uuid,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 25), 100));
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_total_count bigint;
  v_visits jsonb;
BEGIN
  IF v_actor IS NULL
     OR COALESCE(auth.jwt() -> 'app_metadata' ->> 'admin', 'false') <> 'true' THEN
    RAISE EXCEPTION 'Admin access required.';
  END IF;
  IF p_device_uuid IS NULL THEN
    RAISE EXCEPTION 'A device identifier is required.';
  END IF;

  SELECT count(*) INTO v_total_count
  FROM public.device_activity_visits
  WHERE device_uuid = p_device_uuid;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'visit_uuid', visit.visit_uuid,
      'started_at', visit.started_at,
      'last_activity_at', visit.last_activity_at,
      'user_id', visit.user_id,
      'account_email', account.email
    )
    ORDER BY visit.started_at DESC, visit.visit_uuid DESC
  ), '[]'::jsonb)
  INTO v_visits
  FROM (
    SELECT visit_uuid, started_at, last_activity_at, user_id
    FROM public.device_activity_visits
    WHERE device_uuid = p_device_uuid
    ORDER BY started_at DESC, visit_uuid DESC
    LIMIT v_limit
    OFFSET v_offset
  ) AS visit
  LEFT JOIN auth.users AS account ON account.id = visit.user_id;

  RETURN jsonb_build_object(
    'visits', v_visits,
    'total_count', v_total_count
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.purge_old_device_activity()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_deleted_visits bigint;
BEGIN
  DELETE FROM public.device_activity_visits
  WHERE started_at < clock_timestamp() - interval '12 months';
  GET DIAGNOSTICS v_deleted_visits = ROW_COUNT;

  DELETE FROM public.device_activity_devices AS device
  WHERE device.last_seen_at < clock_timestamp() - interval '24 months';

  RETURN v_deleted_visits;
END;
$function$;

ALTER FUNCTION public.record_device_activity_visit(uuid, uuid, text)
  OWNER TO postgres;
ALTER FUNCTION public.touch_device_activity_visit(uuid, uuid)
  OWNER TO postgres;
ALTER FUNCTION public.link_device_activity_visit(uuid, uuid)
  OWNER TO postgres;
ALTER FUNCTION public.get_admin_device_activity(integer, integer)
  OWNER TO postgres;
ALTER FUNCTION public.get_admin_device_visit_history(uuid, integer, integer)
  OWNER TO postgres;
ALTER FUNCTION public.purge_old_device_activity()
  OWNER TO postgres;

REVOKE ALL ON FUNCTION public.record_device_activity_visit(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.touch_device_activity_visit(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.link_device_activity_visit(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_admin_device_activity(integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_admin_device_visit_history(uuid, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.purge_old_device_activity()
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.record_device_activity_visit(uuid, uuid, text)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_device_activity_visit(uuid, uuid)
  TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_device_activity_visit(uuid, uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_device_activity(integer, integer)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_device_visit_history(uuid, integer, integer)
  TO authenticated;

SELECT cron.unschedule(jobid)
FROM cron.job
WHERE jobname = 'coinmaster-device-activity-retention';

SELECT cron.schedule(
  'coinmaster-device-activity-retention',
  '15 3 * * *',
  'SELECT public.purge_old_device_activity();'
);

COMMIT;
