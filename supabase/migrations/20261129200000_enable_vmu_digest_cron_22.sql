-- Enable VMU defect digests at 10:00 and 22:00 Europe/London.
-- Owner-approved plan: fix/vmu-digest-cron-22.
-- Dual UTC hours cover GMT/BST; Edge gates on London wall hour.
-- Use cron.alter_job / cron.schedule only (direct UPDATE on cron.job is denied).

UPDATE public.settings
SET description =
  'When true, twice-daily VMU defect digest emails are sent (10:00 and 22:00 Europe/London).'
WHERE key = 'vmu_defect_alerts_enabled';

UPDATE public.settings
SET description =
  'Manual Shunters tug check digest recipients (comma/semicolon/newline-separated). No automatic role=vmu recipients.'
WHERE key = 'vmu_defect_alert_emails';

COMMENT ON TABLE public.vmu_defect_digest_sends IS
  'Idempotent ledger for twice-daily VMU defect digest emails (morning 10:00 / evening 22:00 Europe/London).';

COMMENT ON TABLE public.vmu_defect_alert_sends IS
  'Per-damage ledger: each open defect is emailed at most once (status=sent).';

DO $$
DECLARE
  morning_id bigint;
  evening_id bigint;
BEGIN
  SELECT jobid INTO morning_id
  FROM cron.job
  WHERE jobname = 'vmu-defect-digest-morning'
  LIMIT 1;

  IF morning_id IS NOT NULL THEN
    PERFORM cron.alter_job(
      morning_id,
      schedule := '0 9,10 * * *',
      command := $cmd$
  SELECT CASE
    WHEN EXTRACT(HOUR FROM (now() AT TIME ZONE 'Europe/London')) = 10
     AND EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Europe/London')) = 0
    THEN net.http_post(
      url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/notify-vmu-defect',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
          LIMIT 1
        ),
        'Content-Type', 'application/json'
      ),
      body := jsonb_build_object('slot', 'morning'),
      timeout_milliseconds := 120000
    )
    ELSE NULL
  END;
  $cmd$,
      active := true
    );
  ELSE
    PERFORM cron.schedule(
      'vmu-defect-digest-morning',
      '0 9,10 * * *',
      $cmd$
  SELECT CASE
    WHEN EXTRACT(HOUR FROM (now() AT TIME ZONE 'Europe/London')) = 10
     AND EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Europe/London')) = 0
    THEN net.http_post(
      url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/notify-vmu-defect',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
          LIMIT 1
        ),
        'Content-Type', 'application/json'
      ),
      body := jsonb_build_object('slot', 'morning'),
      timeout_milliseconds := 120000
    )
    ELSE NULL
  END;
  $cmd$
    );
    PERFORM cron.alter_job(
      (SELECT jobid FROM cron.job WHERE jobname = 'vmu-defect-digest-morning' LIMIT 1),
      active := true
    );
  END IF;

  SELECT jobid INTO evening_id
  FROM cron.job
  WHERE jobname = 'vmu-defect-digest-evening'
  LIMIT 1;

  IF evening_id IS NOT NULL THEN
    PERFORM cron.alter_job(
      evening_id,
      schedule := '0 21,22 * * *',
      command := $cmd$
  SELECT CASE
    WHEN EXTRACT(HOUR FROM (now() AT TIME ZONE 'Europe/London')) = 22
     AND EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Europe/London')) = 0
    THEN net.http_post(
      url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/notify-vmu-defect',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
          LIMIT 1
        ),
        'Content-Type', 'application/json'
      ),
      body := jsonb_build_object('slot', 'evening'),
      timeout_milliseconds := 120000
    )
    ELSE NULL
  END;
  $cmd$,
      active := true
    );
  ELSE
    PERFORM cron.schedule(
      'vmu-defect-digest-evening',
      '0 21,22 * * *',
      $cmd$
  SELECT CASE
    WHEN EXTRACT(HOUR FROM (now() AT TIME ZONE 'Europe/London')) = 22
     AND EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Europe/London')) = 0
    THEN net.http_post(
      url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/notify-vmu-defect',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
          LIMIT 1
        ),
        'Content-Type', 'application/json'
      ),
      body := jsonb_build_object('slot', 'evening'),
      timeout_milliseconds := 120000
    )
    ELSE NULL
  END;
  $cmd$
    );
    PERFORM cron.alter_job(
      (SELECT jobid FROM cron.job WHERE jobname = 'vmu-defect-digest-evening' LIMIT 1),
      active := true
    );
  END IF;
END $$;

-- One-shot catch-up for today's missed morning slot (idempotent via digest:morning:YYYY-MM-DD).
-- Safe to re-run: Edge returns already_claimed if the morning ledger row exists.
SELECT net.http_post(
  url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/notify-vmu-defect',
  headers := jsonb_build_object(
    'Authorization', 'Bearer ' || (
      SELECT decrypted_secret
      FROM vault.decrypted_secrets
      WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
      LIMIT 1
    ),
    'Content-Type', 'application/json'
  ),
  body := jsonb_build_object('slot', 'morning'),
  timeout_milliseconds := 120000
);
