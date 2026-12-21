-- Bugbot PR 108: Saturday digest/change week window, and keep the digest
-- ledger row when an anchor rota slot is deleted.
-- Apply to production only after the owner approves.

CREATE OR REPLACE FUNCTION public.get_due_rota_assignment_push_targets(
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
  week_bounds AS (
    SELECT
      CASE
        WHEN EXTRACT(DOW FROM today)::integer = 6 THEN today
        ELSE (
          (today + 1)
          + ((6 - EXTRACT(DOW FROM (today + 1))::integer + 7) % 7)
        )::date
      END AS week_start,
      CASE
        WHEN EXTRACT(DOW FROM today)::integer = 6 THEN today + 6
        ELSE (
          (today + 1)
          + ((6 - EXTRACT(DOW FROM (today + 1))::integer + 7) % 7)
          + 6
        )::date
      END AS week_end
    FROM london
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
  'Rota digest targets for the Sat-Fri week. On Saturday the week starts today; otherwise it starts on the Saturday on or after tomorrow.';

REVOKE ALL ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_due_rota_assignment_push_targets(timestamptz) TO service_role;

ALTER TABLE public.rota_assignment_push_sends
  ALTER COLUMN scheduled_rota_id DROP NOT NULL;

DO $$
DECLARE
  conname text;
BEGIN
  SELECT c.conname INTO conname
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'rota_assignment_push_sends'
    AND c.contype = 'f'
    AND pg_get_constraintdef(c.oid) ILIKE '%scheduled_rota_id%';
  IF conname IS NOT NULL THEN
    EXECUTE format(
      'ALTER TABLE public.rota_assignment_push_sends DROP CONSTRAINT %I',
      conname
    );
  END IF;
END $$;

ALTER TABLE public.rota_assignment_push_sends
  ADD CONSTRAINT rota_assignment_push_sends_scheduled_rota_id_fkey
  FOREIGN KEY (scheduled_rota_id)
  REFERENCES public.scheduled_rota(id)
  ON DELETE SET NULL;
