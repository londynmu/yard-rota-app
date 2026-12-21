-- Friday evening retry of the rota digest, and a later change check.
-- Starts inactive. Apply and enable only after the owner approves.
-- Does not change the Friday 18:00 digest job.

DO $$
DECLARE
  existing_id bigint;
  retry_cmd text := $cmd$
  SELECT CASE
    WHEN EXTRACT(ISODOW FROM (now() AT TIME ZONE 'Europe/London')) = 5
     AND EXTRACT(HOUR FROM (now() AT TIME ZONE 'Europe/London')) = 20
     AND EXTRACT(MINUTE FROM (now() AT TIME ZONE 'Europe/London')) = 0
    THEN net.http_post(
      url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/send-rota-assignment-push',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
          LIMIT 1
        ),
        'Content-Type', 'application/json'
      ),
      body := '{"mode":"retry"}'::jsonb,
      timeout_milliseconds := 60000
    )
    ELSE NULL
  END;
  $cmd$;
  change_cmd text := $cmd$
  SELECT CASE
    WHEN (
      EXTRACT(ISODOW FROM (now() AT TIME ZONE 'Europe/London')) = 5
      AND EXTRACT(HOUR FROM (now() AT TIME ZONE 'Europe/London')) >= 20
    ) OR EXTRACT(ISODOW FROM (now() AT TIME ZONE 'Europe/London')) = 6
    THEN net.http_post(
      url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/send-rota-assignment-push',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
          LIMIT 1
        ),
        'Content-Type', 'application/json'
      ),
      body := '{"mode":"changes"}'::jsonb,
      timeout_milliseconds := 60000
    )
    ELSE NULL
  END;
  $cmd$;
BEGIN
  SELECT jobid INTO existing_id
  FROM cron.job
  WHERE jobname = 'rota-assignment-push-retry'
  LIMIT 1;

  IF existing_id IS NULL THEN
    PERFORM cron.schedule('rota-assignment-push-retry', '0 19,20 * * 5', retry_cmd);
    SELECT jobid INTO existing_id
    FROM cron.job
    WHERE jobname = 'rota-assignment-push-retry'
    LIMIT 1;
    -- Direct UPDATE on cron.job is denied. Pause with cron.alter_job.
    PERFORM cron.alter_job(existing_id, active := false);
  END IF;

  SELECT jobid INTO existing_id
  FROM cron.job
  WHERE jobname = 'rota-assignment-change-notice'
  LIMIT 1;

  IF existing_id IS NULL THEN
    PERFORM cron.schedule('rota-assignment-change-notice', '0 * * * 5,6', change_cmd);
    SELECT jobid INTO existing_id
    FROM cron.job
    WHERE jobname = 'rota-assignment-change-notice'
    LIMIT 1;
    PERFORM cron.alter_job(existing_id, active := false);
  END IF;
END $$;
