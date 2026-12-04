-- Push rules:
--   breaks: T-10 + T-5 before end (replace at-start)
--   rota digest: Friday 18:00 Europe/London, own slots Sat→Fri only
-- Cron jobs stay inactive until smoke + owner approval.
-- Do NOT apply to production until the owner explicitly approves.

-- ---------------------------------------------------------------------------
-- break_push_sends.kind: allow t5_end (keep legacy 'start' for old rows)
-- ---------------------------------------------------------------------------
ALTER TABLE public.break_push_sends
  DROP CONSTRAINT IF EXISTS break_push_sends_kind_check;

ALTER TABLE public.break_push_sends
  ADD CONSTRAINT break_push_sends_kind_check
  CHECK (kind IN ('t10', 'start', 't5_end'));

COMMENT ON TABLE public.break_push_sends IS
  'Idempotent ledger for break FCM (t10 before start, t5_end before end).';

-- ---------------------------------------------------------------------------
-- get_due_break_push_targets: t10 + t5_end
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_due_break_push_targets(
  at_time timestamptz DEFAULT now()
)
RETURNS TABLE(
  break_id uuid,
  user_id uuid,
  kind text,
  wall_start timestamptz,
  start_hm text,
  idempotency_key text,
  fcm_token text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH params AS (
    SELECT
      at_time AS instant,
      (at_time AT TIME ZONE 'Europe/London')::date AS london_today
  ),
  candidates AS (
    SELECT
      sb.id AS break_id,
      sb.user_id,
      sb.break_start_time,
      COALESCE(sb.break_duration_minutes, 30) AS duration_minutes,
      CASE
        WHEN sb.shift_type = 'night'
          AND sb.break_start_time < TIME '07:00'
        THEN ((sb.date + 1) + sb.break_start_time) AT TIME ZONE 'Europe/London'
        ELSE (sb.date + sb.break_start_time) AT TIME ZONE 'Europe/London'
      END AS wall_start
    FROM public.scheduled_breaks sb
    CROSS JOIN params p
    WHERE sb.user_id IS NOT NULL
      AND sb.date BETWEEN (p.london_today - 1) AND (p.london_today + 1)
  ),
  with_end AS (
    SELECT
      c.*,
      c.wall_start + make_interval(mins => c.duration_minutes) AS wall_end
    FROM candidates c
  ),
  due AS (
    SELECT
      c.break_id,
      c.user_id,
      't10'::text AS kind,
      c.wall_start,
      to_char(c.wall_start AT TIME ZONE 'Europe/London', 'HH24:MI') AS start_hm,
      format(
        'break:%s:t10:%s',
        c.break_id,
        to_char(c.wall_start AT TIME ZONE 'Europe/London', 'YYYYMMDDHH24MI')
      ) AS idempotency_key
    FROM with_end c
    CROSS JOIN params p
    WHERE c.wall_start >= p.instant + interval '9 minutes'
      AND c.wall_start < p.instant + interval '11 minutes'

    UNION ALL

    SELECT
      c.break_id,
      c.user_id,
      't5_end'::text AS kind,
      c.wall_start,
      to_char(c.wall_end AT TIME ZONE 'Europe/London', 'HH24:MI') AS start_hm,
      format(
        'break:%s:t5_end:%s',
        c.break_id,
        to_char(c.wall_end AT TIME ZONE 'Europe/London', 'YYYYMMDDHH24MI')
      ) AS idempotency_key
    FROM with_end c
    CROSS JOIN params p
    WHERE c.wall_end >= p.instant + interval '4 minutes'
      AND c.wall_end < p.instant + interval '6 minutes'
  )
  SELECT
    d.break_id,
    d.user_id,
    d.kind,
    d.wall_start,
    d.start_hm,
    d.idempotency_key,
    dt.token AS fcm_token
  FROM due d
  INNER JOIN public.profiles pr
    ON pr.id = d.user_id
   AND COALESCE(pr.push_opt_in, true) = true
   AND pr.deleted_at IS NULL
   AND COALESCE(pr.is_active, true)
  INNER JOIN public.device_tokens dt
    ON dt.user_id = d.user_id
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.break_push_sends s
    WHERE s.idempotency_key = d.idempotency_key
      AND s.status = 'sent'
  )
  ORDER BY d.user_id, d.idempotency_key, dt.updated_at DESC NULLS LAST, dt.created_at DESC;
$$;

COMMENT ON FUNCTION public.get_due_break_push_targets(timestamptz) IS
  'FCM break targets: t10 (9–11m before start) and t5_end (4–6m before end), Europe/London.';

REVOKE ALL ON FUNCTION public.get_due_break_push_targets(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_due_break_push_targets(timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.get_due_break_push_targets(timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_due_break_push_targets(timestamptz) TO service_role;

-- ---------------------------------------------------------------------------
-- get_due_rota_assignment_push_targets: upcoming Sat→Fri week only
-- Week start = next Saturday on/after London tomorrow (same as WhatsApp).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_due_rota_assignment_push_targets(
  at_time timestamptz DEFAULT now()
)
RETURNS TABLE(
  scheduled_rota_id uuid,
  user_id uuid,
  idempotency_key text,
  fcm_token text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH london AS (
    SELECT (at_time AT TIME ZONE 'Europe/London')::date AS today
  ),
  tomorrow AS (
    SELECT (today + 1) AS d FROM london
  ),
  week_bounds AS (
    SELECT
      (d + ((6 - EXTRACT(DOW FROM d)::integer + 7) % 7))::date AS week_start,
      (d + ((6 - EXTRACT(DOW FROM d)::integer + 7) % 7) + 6)::date AS week_end
    FROM tomorrow
  ),
  due AS (
    SELECT DISTINCT ON (sr.id)
      sr.id AS scheduled_rota_id,
      sr.user_id,
      format('rota_assignment_push:%s', sr.id) AS idempotency_key,
      dt.token AS fcm_token
    FROM public.scheduled_rota sr
    CROSS JOIN week_bounds w
    INNER JOIN public.profiles pr
      ON pr.id = sr.user_id
     AND pr.deleted_at IS NULL
     AND COALESCE(pr.is_active, true)
     AND COALESCE(pr.push_opt_in, true) = true
    INNER JOIN public.device_tokens dt
      ON dt.user_id = sr.user_id
    WHERE sr.user_id IS NOT NULL
      AND sr.date >= w.week_start
      AND sr.date <= w.week_end
      AND NOT EXISTS (
        SELECT 1
        FROM public.rota_assignment_push_sends s
        WHERE s.idempotency_key = format('rota_assignment_push:%s', sr.id)
          AND s.status = 'sent'
      )
    ORDER BY sr.id, dt.updated_at DESC NULLS LAST, dt.created_at DESC
  )
  SELECT
    due.scheduled_rota_id,
    due.user_id,
    due.idempotency_key,
    due.fcm_token
  FROM due
  ORDER BY due.user_id, due.scheduled_rota_id;
$$;

COMMENT ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) IS
  'FCM rota week digest targets: own scheduled_rota rows in upcoming Sat→Fri (Europe/London).';

COMMENT ON TABLE public.rota_assignment_push_sends IS
  'Idempotent ledger for Friday 18:00 Europe/London Sat→Fri rota FCM digests.';

REVOKE ALL ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) TO service_role;

-- ---------------------------------------------------------------------------
-- Cron: rota digest Friday 18:00 Europe/London (inactive until owner OK)
-- Replaces previous 10:00 / 16:00 London windows.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  existing_id bigint;
BEGIN
  SELECT jobid INTO existing_id
  FROM cron.job
  WHERE jobname = 'rota-assignment-push-digest'
  LIMIT 1;

  IF existing_id IS NOT NULL THEN
    PERFORM cron.alter_job(
      existing_id,
      schedule := '0 17,18 * * 5',
      command := $cmd$
  SELECT CASE
    WHEN EXTRACT(ISODOW FROM (now() AT TIME ZONE 'Europe/London')) = 5
     AND EXTRACT(HOUR FROM (now() AT TIME ZONE 'Europe/London')) = 18
     AND EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Europe/London')) = 0
    THEN net.http_post(
      url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/send-rota-assignment-push',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
          LIMIT 1
        ),
        'Content-Type', 'application/json'
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    )
    ELSE NULL
  END;
  $cmd$,
      active := false
    );
  ELSE
    PERFORM cron.schedule(
      'rota-assignment-push-digest',
      '0 17,18 * * 5',
      $cmd$
  SELECT CASE
    WHEN EXTRACT(ISODOW FROM (now() AT TIME ZONE 'Europe/London')) = 5
     AND EXTRACT(HOUR FROM (now() AT TIME ZONE 'Europe/London')) = 18
     AND EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Europe/London')) = 0
    THEN net.http_post(
      url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/send-rota-assignment-push',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
          LIMIT 1
        ),
        'Content-Type', 'application/json'
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    )
    ELSE NULL
  END;
  $cmd$
    );
    PERFORM cron.alter_job(
      (SELECT jobid FROM cron.job WHERE jobname = 'rota-assignment-push-digest' LIMIT 1),
      active := false
    );
  END IF;
END $$;
