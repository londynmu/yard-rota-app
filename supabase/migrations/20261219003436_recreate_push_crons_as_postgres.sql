-- Recreate break/pre-check push crons as the current role (postgres in Dashboard / CLI).
-- Jobs owned by supabase_read_only_user cannot read Vault secrets and cannot be
-- altered or deleted by postgres (unique key is jobname + username).
-- cron.schedule() as postgres creates or updates only the postgres-owned copy.
-- Do not GRANT Vault decrypt to supabase_read_only_user.
-- Apply only after owner approval. Do not use a blind supabase db push if
-- local and remote migration history differ.

DO $$
DECLARE
  break_cmd text := $cmd$
  SELECT net.http_post(
    url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/send-break-push-reminders',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (
        SELECT decrypted_secret
        FROM vault.decrypted_secrets
        WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
        LIMIT 1
      ),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $cmd$;
  precheck_cmd text := $cmd$
  SELECT net.http_post(
    url := 'https://jkjvtvwedjiupxoibpld.supabase.co/functions/v1/send-precheck-push-reminders',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (
        SELECT decrypted_secret
        FROM vault.decrypted_secrets
        WHERE name = 'SUPABASE_SERVICE_ROLE_KEY'
        LIMIT 1
      ),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $cmd$;
  break_id bigint;
  precheck_id bigint;
BEGIN
  SELECT jobid INTO break_id
  FROM cron.job
  WHERE jobname = 'break-push-reminders'
    AND username = current_user
  LIMIT 1;

  IF break_id IS NULL THEN
    PERFORM cron.schedule('break-push-reminders', '* * * * *', break_cmd);
    SELECT jobid INTO break_id
    FROM cron.job
    WHERE jobname = 'break-push-reminders'
      AND username = current_user
    LIMIT 1;
  END IF;

  PERFORM cron.alter_job(
    break_id,
    schedule := '* * * * *',
    command := break_cmd,
    active := true
  );

  SELECT jobid INTO precheck_id
  FROM cron.job
  WHERE jobname = 'precheck-push-reminders'
    AND username = current_user
  LIMIT 1;

  IF precheck_id IS NULL THEN
    PERFORM cron.schedule('precheck-push-reminders', '*/10 * * * *', precheck_cmd);
    SELECT jobid INTO precheck_id
    FROM cron.job
    WHERE jobname = 'precheck-push-reminders'
      AND username = current_user
    LIMIT 1;
  END IF;

  PERFORM cron.alter_job(
    precheck_id,
    schedule := '*/10 * * * *',
    command := precheck_cmd,
    active := true
  );
END $$;
