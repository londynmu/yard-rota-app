-- Friday digest targets: one row per slot and device token.
-- Users with no token are still returned so the inbox can be written.
-- Idempotency is one digest per user per Sat-Fri week.
-- Apply to production only after the owner approves.

DROP FUNCTION IF EXISTS public.get_due_rota_assignment_push_targets(timestamptz);

CREATE FUNCTION public.get_due_rota_assignment_push_targets(
  at_time timestamptz DEFAULT now()
)
RETURNS TABLE(
  scheduled_rota_id uuid,
  user_id uuid,
  idempotency_key text,
  fcm_token text,
  week_start date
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
    SELECT
      sr.id AS scheduled_rota_id,
      sr.user_id,
      format('rota_digest:%s:%s', w.week_start, sr.user_id) AS idempotency_key,
      dt.token AS fcm_token,
      w.week_start
    FROM public.scheduled_rota sr
    CROSS JOIN week_bounds w
    INNER JOIN public.profiles pr
      ON pr.id = sr.user_id
     AND pr.deleted_at IS NULL
     AND COALESCE(pr.is_active, true)
    LEFT JOIN public.device_tokens dt
      ON dt.user_id = sr.user_id
    WHERE sr.user_id IS NOT NULL
      AND sr.date >= w.week_start
      AND sr.date <= w.week_end
      AND NOT EXISTS (
        SELECT 1
        FROM public.rota_assignment_push_sends s
        WHERE s.idempotency_key = format('rota_digest:%s:%s', w.week_start, sr.user_id)
          AND s.status = 'sent'
      )
  )
  SELECT
    due.scheduled_rota_id,
    due.user_id,
    due.idempotency_key,
    due.fcm_token,
    due.week_start
  FROM due
  ORDER BY due.user_id, due.scheduled_rota_id;
$$;

COMMENT ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) IS
  'Friday rota digest targets for the upcoming Sat-Fri week. One digest key per user and week. Includes users with no device token.';

REVOKE ALL ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) TO service_role;
