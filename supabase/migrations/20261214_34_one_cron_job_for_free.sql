-- STATUS: APPLIED 2026-12-14 (lighten_for_free_*).
--
-- Measured with pg_stat_statements from 2026-12-10 to 2026-12-14 on Supabase
-- Free (Nano): 35,655 s of database time in total, of which:
--   pg_cron writing its own run history (cron.job_run_details)  31,364 s  88%
--   pg_net bookkeeping for the jobs' HTTP calls                   2,482 s   7%
--   everything the two apps asked for through the API               574 s   1.6%
-- cron.log_run can't be switched off on Supabase, so the lever is fewer runs.
--
-- 1. One job every five minutes instead of three (monitor at :00, event-jobs
--    at :02, waitlist-expiry at :03). The `monitor` job now makes all three
--    calls, which cuts the history writes by two-thirds. event-jobs still
--    only calls out when public.event_jobs_due() says there's work.
-- 2. btree_gist was installed in public and nothing used it (no exclusion
--    constraints, no GiST indexes). It put 188 of the 229 functions in public,
--    all of which PostgREST loads into its schema cache at startup.
-- 3. PostgREST loads that schema cache as `authenticator`, whose 8s statement
--    timeout kept cancelling the load on a swapping box: /rest/v1 answered
--    503 PGRST002 for 25+ minutes after the 2026-12-14 09:12 restart.
--    anon (3s) and authenticated (8s) keep their own limits; service_role
--    inherits this one. To undo: alter role authenticator set statement_timeout = '8s';

drop extension if exists btree_gist;

alter role authenticator set statement_timeout = '60s';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';

select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'monitor'),
  schedule := '*/5 * * * *',
  command := $cmd$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'forma_admin_url' limit 1) || '/api/internal/monitor',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'CRON_SECRET' limit 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000);

  select net.http_post(
    url := 'https://yzcerbbiifususbxczns.supabase.co/functions/v1/waitlist-expiry',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'CRON_SECRET' limit 1)),
    body := '{}'::jsonb);

  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'forma_admin_url' limit 1) || '/api/internal/event-jobs',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'CRON_SECRET' limit 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000)
  where public.event_jobs_due();
  $cmd$
);

select cron.unschedule('event-jobs') where exists (select 1 from cron.job where jobname = 'event-jobs');
select cron.unschedule('waitlist-expiry') where exists (select 1 from cron.job where jobname = 'waitlist-expiry');
