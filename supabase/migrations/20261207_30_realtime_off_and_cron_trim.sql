-- STATUS: APPLIED 2026-12-07 (realtime_off_and_cron_trim).
--
-- Lighten the database's background load so it fits Supabase Free (Nano:
-- 0.5 GB RAM, shared CPU).
--
-- Measured on 2026-11-27:
--   * Realtime postgres_changes on `bookings` (admin dashboard listener) was
--     52% of all database time: the Realtime service polls the change log
--     non-stop while any subscriber is connected.
--   * The every-minute event-jobs check + its run history was ~13%.
--
-- 1. Realtime off. The admin dashboard and timetable now check for booking
--    changes every 15s while the tab is visible and reload only when
--    something changed (20261207_31, booking-auto-refresh.tsx).
--    Nothing else (burn-public, forma) subscribes to these tables.
--    To turn it back on: alter publication supabase_realtime add table
--    public.bookings, public.waitlist;
--
-- 2. Keep 1 day of pg_cron run history instead of 7 (event-jobs alone adds
--    ~1,440 rows a day), but always keep each job's last 14 runs so the
--    weekly jobs (owner-weekly-summary, instructor-schedule-reminder) still
--    show their history and last success in the monitor.
--
-- Also run by hand on 2026-12-07 (can't run inside a migration):
--   vacuum full net._http_response;   -- 15 MB for 144 rows → 248 kB

alter publication supabase_realtime drop table public.bookings;
alter publication supabase_realtime drop table public.waitlist;

select cron.unschedule('cron-history-cleanup')
where exists (select 1 from cron.job where jobname = 'cron-history-cleanup');

select cron.schedule(
  'cron-history-cleanup',
  '30 3 * * *',
  $$
  delete from cron.job_run_details d
   using (
     select runid,
            row_number() over (partition by jobid order by start_time desc) as rn
       from cron.job_run_details
   ) r
   where d.runid = r.runid
     and r.rn > 14
     and d.end_time < now() - interval '1 day'
  $$
);
