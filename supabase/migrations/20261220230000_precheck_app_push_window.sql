-- App pre-check push window is separate from WhatsApp.
-- A pre-shift check from 1 hour before start counts as done.
-- WhatsApp continues to use get_missing_precheck_reminder_targets.
-- Apply to production only after the owner approves.

CREATE OR REPLACE FUNCTION public.get_due_precheck_push_targets(
  at_time timestamptz DEFAULT now()
)
RETURNS TABLE(
  user_id uuid,
  rota_id uuid,
  first_name text,
  start_time text,
  idempotency_key text,
  fcm_token text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH clock AS (
    SELECT
      at_time AS instant,
      (at_time AT TIME ZONE 'Europe/London')::date AS london_today
  ),
  raw_shifts AS (
    SELECT
      r.id AS rota_id,
      r.user_id,
      r.date::date AS rota_date,
      r.start_time::time AS start_time,
      r.end_time::time AS end_time
    FROM public.scheduled_rota r
    CROSS JOIN clock c
    WHERE r.user_id IS NOT NULL
      AND r.date IS NOT NULL
      AND r.start_time IS NOT NULL
      AND r.end_time IS NOT NULL
      AND r.date BETWEEN (c.london_today - 1) AND c.london_today
  ),
  intervals AS (
    SELECT
      rota_id,
      user_id,
      rota_date,
      start_time,
      end_time,
      ((rota_date + start_time) AT TIME ZONE 'Europe/London') AS shift_start,
      (
        CASE
          WHEN end_time <= start_time THEN ((rota_date + 1) + end_time)
          ELSE (rota_date + end_time)
        END
      ) AT TIME ZONE 'Europe/London' AS shift_end
    FROM raw_shifts
  ),
  open_shift AS (
    SELECT DISTINCT ON (i.user_id)
      i.rota_id,
      i.user_id,
      i.start_time,
      i.shift_start,
      i.shift_end
    FROM intervals i
    CROSS JOIN clock c
    WHERE c.instant >= i.shift_start
      AND c.instant < i.shift_end
    ORDER BY i.user_id, i.shift_start DESC
  )
  SELECT
    o.user_id,
    o.rota_id,
    COALESCE(pr.first_name, '') AS first_name,
    to_char(o.start_time, 'HH24:MI') AS start_time,
    format('precheck_push:%s', o.rota_id) AS idempotency_key,
    dt.token AS fcm_token
  FROM open_shift o
  CROSS JOIN clock c
  INNER JOIN public.profiles pr
    ON pr.id = o.user_id
   AND COALESCE(pr.push_opt_in, true) = true
   AND pr.deleted_at IS NULL
   AND COALESCE(pr.is_active, true)
  LEFT JOIN public.device_tokens dt
    ON dt.user_id = o.user_id
  WHERE c.instant >= (o.shift_start + interval '1 hour')
    AND NOT EXISTS (
      SELECT 1
      FROM public.attendance a
      WHERE a.scheduled_rota_id = o.rota_id
        AND a.status IN ('no_show', 'sick', 'other')
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.precheck_submissions ps
      WHERE ps.user_id = o.user_id
        AND ps.check_type = 'pre_shift'
        AND ps.check_time >= (o.shift_start - interval '1 hour')
        AND ps.check_time < o.shift_end
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.precheck_push_sends s
      WHERE s.idempotency_key = format('precheck_push:%s', o.rota_id)
        AND s.status = 'sent'
    );
$$;

COMMENT ON FUNCTION public.get_due_precheck_push_targets(timestamptz) IS
  'App pre-check push targets. Counts a check from 1 hour before Europe/London shift start. WhatsApp window is unchanged.';

REVOKE ALL ON FUNCTION public.get_due_precheck_push_targets(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_due_precheck_push_targets(timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.get_due_precheck_push_targets(timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_due_precheck_push_targets(timestamptz) TO service_role;
