-- Token claim, account token cleanup, and read-only inbox delete.
-- Apply to production only after the owner approves.

CREATE OR REPLACE FUNCTION public.claim_device_token(
  p_token text,
  p_platform text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  clean_token text := btrim(COALESCE(p_token, ''));
  clean_platform text := lower(btrim(COALESCE(p_platform, '')));
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;
  IF clean_token = '' THEN
    RAISE EXCEPTION 'Token required';
  END IF;
  IF clean_platform NOT IN ('android', 'ios') THEN
    RAISE EXCEPTION 'Invalid platform';
  END IF;

  INSERT INTO public.device_tokens (user_id, token, platform, updated_at)
  VALUES (uid, clean_token, clean_platform, now())
  ON CONFLICT (token) DO UPDATE
    SET user_id = uid,
        platform = EXCLUDED.platform,
        updated_at = now();
END;
$$;

COMMENT ON FUNCTION public.claim_device_token(text, text) IS
  'Pins one device token to the signed-in user. Does not move that user''s other phones.';

REVOKE ALL ON FUNCTION public.claim_device_token(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_device_token(text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.claim_device_token(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_device_token(text, text) TO service_role;

CREATE OR REPLACE FUNCTION private.anonymise_account(target uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  anonymised_email text := format('deleted-%s@deleted.invalid', target);
  personal_table text;
  personal_column text;
BEGIN
  FOR personal_table, personal_column IN
    SELECT v.tbl, v.col
      FROM (VALUES
        ('public.availability', 'user_id'),
        ('public.user_day_notes', 'user_id'),
        ('public.page_visits', 'user_id'),
        ('public.notifications', 'recipient_id'),
        ('public.device_tokens', 'user_id')
      ) AS v(tbl, col)
  LOOP
    IF to_regclass(personal_table) IS NOT NULL AND EXISTS (
      SELECT 1
        FROM pg_catalog.pg_attribute a
       WHERE a.attrelid = to_regclass(personal_table)
         AND a.attname = personal_column
         AND NOT a.attisdropped
    ) THEN
      EXECUTE format(
        'DELETE FROM %s WHERE %I = $1',
        to_regclass(personal_table),
        personal_column
      ) USING target;
    END IF;
  END LOOP;

  UPDATE public.profiles
     SET first_name = 'Deleted',
         last_name = 'user',
         email = anonymised_email,
         avatar_url = NULL,
         yard_system_id = NULL,
         phone_e164 = NULL,
         whatsapp_opt_in = false,
         whatsapp_opt_in_at = NULL,
         whatsapp_opt_in_by = NULL,
         role = 'user',
         account_status = 'rejected',
         is_active = false,
         deleted_at = coalesce(deleted_at, now()),
         updated_at = now()
   WHERE id = target;

  UPDATE auth.users
     SET email = anonymised_email,
         phone = NULL,
         encrypted_password = '',
         raw_user_meta_data = '{}'::jsonb,
         banned_until = 'infinity',
         updated_at = now()
   WHERE id = target;

  DELETE FROM auth.identities WHERE user_id = target;
  DELETE FROM auth.sessions WHERE user_id = target;
END;
$$;

REVOKE ALL ON FUNCTION private.anonymise_account(uuid) FROM public, anon, authenticated;

ALTER TABLE public.rota_assignment_push_sends
  ALTER COLUMN scheduled_rota_id DROP NOT NULL;

DROP POLICY IF EXISTS notifications_delete ON public.notifications;
CREATE POLICY notifications_delete ON public.notifications
  FOR DELETE
  TO authenticated
  USING (
    (SELECT auth.uid()) = recipient_id
    AND is_read = true
  );
