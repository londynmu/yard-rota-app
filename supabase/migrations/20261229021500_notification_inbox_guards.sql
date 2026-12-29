-- Inbox shows only the signed-in person's rows.
-- A cleared card must not come back. One reminder key writes one card.
-- Break start reminder is a third card, beside T-10 and T-5 before end.
-- Apply to production only after the owner approves.

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notifications_select ON public.notifications;
CREATE POLICY notifications_select ON public.notifications
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = recipient_id);

DROP POLICY IF EXISTS notifications_update ON public.notifications;
CREATE POLICY notifications_update ON public.notifications
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = recipient_id)
  WITH CHECK ((SELECT auth.uid()) = recipient_id);

DROP POLICY IF EXISTS notifications_delete ON public.notifications;
CREATE POLICY notifications_delete ON public.notifications
  FOR DELETE
  TO authenticated
  USING (
    (SELECT auth.uid()) = recipient_id
    AND is_read = true
  );

CREATE UNIQUE INDEX IF NOT EXISTS notifications_recipient_type_idempotency_uidx
  ON public.notifications (
    recipient_id,
    type,
    (metadata->>'idempotency_key')
  )
  WHERE COALESCE(metadata->>'idempotency_key', '') <> '';

ALTER TABLE public.break_push_sends
  ADD COLUMN IF NOT EXISTS inbox_written_at timestamptz,
  ADD COLUMN IF NOT EXISTS reminder_hm text;

ALTER TABLE public.precheck_push_sends
  ADD COLUMN IF NOT EXISTS inbox_written_at timestamptz;

ALTER TABLE public.rota_assignment_push_sends
  ADD COLUMN IF NOT EXISTS inbox_written_at timestamptz;

COMMENT ON COLUMN public.break_push_sends.inbox_written_at IS
  'Set after the inbox card was written once. A later delete must not recreate it.';
COMMENT ON COLUMN public.break_push_sends.reminder_hm IS
  'Clock time shown in the break reminder, HH:MM Europe/London.';
COMMENT ON COLUMN public.precheck_push_sends.inbox_written_at IS
  'Set after the inbox card was written once. A later delete must not recreate it.';
COMMENT ON COLUMN public.rota_assignment_push_sends.inbox_written_at IS
  'Set after the inbox card was written once. A later delete must not recreate it.';

UPDATE public.break_push_sends s
SET inbox_written_at = n.created_at
FROM public.notifications n
WHERE s.inbox_written_at IS NULL
  AND n.recipient_id = s.user_id
  AND n.type = 'break_reminder'
  AND n.metadata->>'idempotency_key' = s.idempotency_key;

UPDATE public.precheck_push_sends s
SET inbox_written_at = n.created_at
FROM public.notifications n
WHERE s.inbox_written_at IS NULL
  AND n.recipient_id = s.user_id
  AND n.type = 'precheck_reminder'
  AND n.metadata->>'idempotency_key' = s.idempotency_key;

UPDATE public.rota_assignment_push_sends s
SET inbox_written_at = n.created_at
FROM public.notifications n
WHERE s.inbox_written_at IS NULL
  AND n.recipient_id = s.user_id
  AND n.type = 'rota_assignment_digest'
  AND n.metadata->>'idempotency_key' = s.idempotency_key;

-- Older sends already had their chance to write the card. Do not flood the
-- inbox again for cards the person already cleared before this change.
UPDATE public.break_push_sends
SET inbox_written_at = created_at
WHERE status = 'sent'
  AND inbox_written_at IS NULL
  AND created_at < now() - interval '2 minutes';

UPDATE public.precheck_push_sends
SET inbox_written_at = created_at
WHERE status = 'sent'
  AND inbox_written_at IS NULL
  AND created_at < now() - interval '2 minutes';

UPDATE public.rota_assignment_push_sends
SET inbox_written_at = created_at
WHERE status = 'sent'
  AND inbox_written_at IS NULL
  AND created_at < now() - interval '2 minutes';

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
      CASE
        WHEN sb.break_duration_minutes IS NULL THEN 30
        ELSE sb.break_duration_minutes
      END AS duration_minutes,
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
      'start'::text AS kind,
      c.wall_start,
      to_char(c.wall_start AT TIME ZONE 'Europe/London', 'HH24:MI') AS start_hm,
      format('break:%s:start', c.break_id) AS idempotency_key
    FROM with_end c
    CROSS JOIN params p
    WHERE c.wall_start <= p.instant
      AND c.wall_start > p.instant - interval '2 minutes'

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
  LEFT JOIN public.device_tokens dt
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
  'Break reminders: T-10, start, and T-5 before end. Europe/London. One key per break and kind.';

REVOKE ALL ON FUNCTION public.get_due_break_push_targets(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_due_break_push_targets(timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.get_due_break_push_targets(timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_due_break_push_targets(timestamptz) TO service_role;
