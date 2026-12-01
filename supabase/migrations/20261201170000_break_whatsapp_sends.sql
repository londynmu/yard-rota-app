-- WhatsApp break-day notifies to shunters (manual admin send from Breaks).
-- Separate ledger from rota_whatsapp_sends / precheck_reminder_sends.
-- Apply to production only after owner approval (approved for this feature).

CREATE TABLE IF NOT EXISTS public.break_whatsapp_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  break_date date NOT NULL,
  shift_type text NOT NULL,
  location text NOT NULL DEFAULT '',
  message_kind text NOT NULL
    CHECK (message_kind IN ('break_day')),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  recipient_e164 text NOT NULL,
  creator_user_id uuid REFERENCES public.profiles(id),
  creator_name text NOT NULL DEFAULT '',
  break_body text NOT NULL DEFAULT '',
  channel text NOT NULL DEFAULT 'whatsapp'
    CHECK (channel IN ('whatsapp')),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'queued', 'sent', 'delivered', 'failed', 'undelivered',
      'read', 'canceled', 'accepted'
    )),
  provider text NOT NULL DEFAULT 'twilio'
    CHECK (provider IN ('twilio')),
  provider_message_sid text,
  error_code text,
  error_message text,
  idempotency_key text NOT NULL,
  trigger text NOT NULL DEFAULT 'ui'
    CHECK (trigger IN ('ui', 'admin_resend')),
  attempt_count integer NOT NULL DEFAULT 1
    CHECK (attempt_count >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS break_whatsapp_sends_idempotency_key_uidx
  ON public.break_whatsapp_sends (idempotency_key);

CREATE INDEX IF NOT EXISTS break_whatsapp_sends_day_user_idx
  ON public.break_whatsapp_sends (break_date, shift_type, location, user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS break_whatsapp_sends_provider_sid_idx
  ON public.break_whatsapp_sends (provider_message_sid)
  WHERE provider_message_sid IS NOT NULL;

COMMENT ON TABLE public.break_whatsapp_sends IS
  'Audit ledger for manual break-day WhatsApp sends to shunters.';

ALTER TABLE public.break_whatsapp_sends ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS break_whatsapp_sends_select_admin ON public.break_whatsapp_sends;
CREATE POLICY break_whatsapp_sends_select_admin
  ON public.break_whatsapp_sends
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

REVOKE ALL ON TABLE public.break_whatsapp_sends FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.break_whatsapp_sends TO authenticated;
GRANT ALL ON TABLE public.break_whatsapp_sends TO service_role;
