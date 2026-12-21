-- Break FCM targets: assigned break + matching rota + not absent.
-- Idempotency is per break and kind, not wall time, so a time change
-- cannot send a second T-10 / T-5 after the first one already went out.
-- Apply to production only after the owner approves.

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
    INNER JOIN public.scheduled_rota sr
      ON sr.user_id = sb.user_id
     AND sr.date = sb.date
     AND sr.shift_type = sb.shift_type
    WHERE sb.user_id IS NOT NULL
      AND sb.date BETWEEN (p.london_today - 1) AND (p.london_today + 1)
      AND NOT EXISTS (
        SELECT 1
        FROM public.attendance a
        WHERE a.scheduled_rota_id = sr.id
          AND a.status IN ('no_show', 'sick', 'other')
      )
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
      format('break:%s:t10', c.break_id) AS idempotency_key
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
      format('break:%s:t5_end', c.break_id) AS idempotency_key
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
    WHERE s.status = 'sent'
      AND (
        s.idempotency_key = d.idempotency_key
        OR s.idempotency_key LIKE d.idempotency_key || ':%'
      )
  )
  ORDER BY d.user_id, d.idempotency_key, dt.updated_at DESC NULLS LAST, dt.created_at DESC;
$$;

COMMENT ON FUNCTION public.get_due_break_push_targets(timestamptz) IS
  'FCM break targets: t10 and t5_end only when the person is still on that rota shift and not no_show/sick/other. Late still qualifies. Key is break id + kind.';

REVOKE ALL ON FUNCTION public.get_due_break_push_targets(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_due_break_push_targets(timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.get_due_break_push_targets(timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_due_break_push_targets(timestamptz) TO service_role;
