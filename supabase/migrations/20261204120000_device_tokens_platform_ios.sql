-- Allow iOS FCM device tokens alongside Android.
-- Do NOT apply to production until the owner explicitly approves.

ALTER TABLE public.device_tokens
  DROP CONSTRAINT IF EXISTS device_tokens_platform_check;

ALTER TABLE public.device_tokens
  ADD CONSTRAINT device_tokens_platform_check
  CHECK (platform IN ('android', 'ios'));

COMMENT ON COLUMN public.device_tokens.platform IS
  'Client platform for FCM token: android or ios.';
