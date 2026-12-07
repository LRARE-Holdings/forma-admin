-- Supabase Free (Nano) can't take everything at once. event-jobs ran every
-- minute and the monitor and waitlist-expiry every five, all in the same second,
-- so the database stalled for seconds at :00, :05… Now:
--   monitor          every 5 min at :00, :05… (Healthchecks.io expects 5 min)
--   event-jobs       every 5 min at :02, :07… (was every minute; it only sends
--                    sale alerts and waitlist emails, which can wait 5 minutes)
--   waitlist-expiry  every 5 min at :03, :08…
select cron.alter_job(job_id := (select jobid from cron.job where jobname = 'event-jobs'), schedule := '2-59/5 * * * *');
select cron.alter_job(job_id := (select jobid from cron.job where jobname = 'waitlist-expiry'), schedule := '3-59/5 * * * *');
