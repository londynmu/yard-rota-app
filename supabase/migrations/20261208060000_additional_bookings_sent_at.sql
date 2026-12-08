-- Additional bookings: send-only time zero + assigned_at + per-slot acks.
-- Stops relying on rota_week_baseline_slots for pending detection (app cutover).
-- DROP of rota_week_baseline_slots is deferred until owner sign-off after cutover.

-- ---------------------------------------------------------------------------
-- 1) scheduled_rota.assigned_at
-- ---------------------------------------------------------------------------
ALTER TABLE public.scheduled_rota
  ADD COLUMN IF NOT EXISTS assigned_at timestamptz;

COMMENT ON COLUMN public.scheduled_rota.assigned_at IS
  'When user_id was assigned (admin insert or claim). Used for additional-bookings time zero.';

CREATE OR REPLACE FUNCTION public.scheduled_rota_set_assigned_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.user_id IS NULL THEN
    NEW.assigned_at := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.assigned_at IS NULL THEN
      NEW.assigned_at := now();
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.user_id IS DISTINCT FROM NEW.user_id THEN
      NEW.assigned_at := now();
    ELSIF NEW.assigned_at IS NULL THEN
      NEW.assigned_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_scheduled_rota_set_assigned_at ON public.scheduled_rota;
CREATE TRIGGER trg_scheduled_rota_set_assigned_at
  BEFORE INSERT OR UPDATE OF user_id ON public.scheduled_rota
  FOR EACH ROW
  EXECUTE FUNCTION public.scheduled_rota_set_assigned_at();

-- ---------------------------------------------------------------------------
-- 2) Week send marker: sent_at on rota_week_baselines (send-to-agency only)
-- ---------------------------------------------------------------------------
ALTER TABLE public.rota_week_baselines
  ADD COLUMN IF NOT EXISTS sent_at timestamptz;

ALTER TABLE public.rota_week_baselines
  ADD COLUMN IF NOT EXISTS sent_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.rota_week_baselines.sent_at IS
  'Time zero for additional bookings; set only on successful full Send to agency.';

-- Backfill sent_at only from historical agency sends (not download/manual).
UPDATE public.rota_week_baselines
SET sent_at = created_at,
    sent_by = COALESCE(sent_by, created_by)
WHERE source = 'send'
  AND sent_at IS NULL;

-- ---------------------------------------------------------------------------
-- 3) Per-slot additional-booking acknowledgements
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rota_additional_booking_acks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start date NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  location text NOT NULL DEFAULT '',
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT rota_additional_booking_acks_unique_assignment
    UNIQUE (week_start, user_id, date, start_time, end_time, location)
);

CREATE INDEX IF NOT EXISTS idx_rota_additional_booking_acks_week_start
  ON public.rota_additional_booking_acks (week_start);

COMMENT ON TABLE public.rota_additional_booking_acks IS
  'Slots closed by Send additional bookings; excluded from pending until full re-send clears them.';

ALTER TABLE public.rota_additional_booking_acks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rota_additional_booking_acks_select ON public.rota_additional_booking_acks;
CREATE POLICY rota_additional_booking_acks_select ON public.rota_additional_booking_acks
  FOR SELECT TO authenticated
  USING (public.is_approved_active_user() AND public.is_admin());

DROP POLICY IF EXISTS rota_additional_booking_acks_insert ON public.rota_additional_booking_acks;
CREATE POLICY rota_additional_booking_acks_insert ON public.rota_additional_booking_acks
  FOR INSERT TO authenticated
  WITH CHECK (public.is_approved_active_user() AND public.is_admin());

DROP POLICY IF EXISTS rota_additional_booking_acks_update ON public.rota_additional_booking_acks;
CREATE POLICY rota_additional_booking_acks_update ON public.rota_additional_booking_acks
  FOR UPDATE TO authenticated
  USING (public.is_approved_active_user() AND public.is_admin())
  WITH CHECK (public.is_approved_active_user() AND public.is_admin());

DROP POLICY IF EXISTS rota_additional_booking_acks_delete ON public.rota_additional_booking_acks;
CREATE POLICY rota_additional_booking_acks_delete ON public.rota_additional_booking_acks
  FOR DELETE TO authenticated
  USING (public.is_approved_active_user() AND public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rota_additional_booking_acks TO authenticated;

-- ---------------------------------------------------------------------------
-- 4) Conservative assigned_at backfill (avoid ghost additional spike)
-- ---------------------------------------------------------------------------
-- Default all existing assignments far in the past.
UPDATE public.scheduled_rota
SET assigned_at = timestamptz '2000-01-01 00:00:00+00'
WHERE user_id IS NOT NULL
  AND assigned_at IS NULL;

-- Weeks with a real agency send: slots still in the old snapshot stay at/before sent_at.
UPDATE public.scheduled_rota sr
SET assigned_at = b.sent_at
FROM public.rota_week_baselines b
JOIN public.rota_week_baseline_slots s ON s.baseline_id = b.id
WHERE b.sent_at IS NOT NULL
  AND sr.user_id = s.user_id
  AND sr.date = s.date
  AND sr.start_time = s.start_time
  AND sr.end_time = s.end_time
  AND COALESCE(sr.location, '') = COALESCE(s.location, '')
  AND sr.user_id IS NOT NULL;

-- Pending extras under the old model (on rota, not in snapshot) stay after sent_at.
UPDATE public.scheduled_rota sr
SET assigned_at = b.sent_at + interval '1 second'
FROM public.rota_week_baselines b
WHERE b.sent_at IS NOT NULL
  AND sr.user_id IS NOT NULL
  AND sr.date >= b.week_start
  AND sr.date < (b.week_start + 7)
  AND NOT EXISTS (
    SELECT 1
    FROM public.rota_week_baseline_slots s
    WHERE s.baseline_id = b.id
      AND s.user_id = sr.user_id
      AND s.date = sr.date
      AND s.start_time = sr.start_time
      AND s.end_time = sr.end_time
      AND COALESCE(s.location, '') = COALESCE(sr.location, '')
  );
