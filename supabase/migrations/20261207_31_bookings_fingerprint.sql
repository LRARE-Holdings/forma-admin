-- STATUS: APPLIED 2026-12-07 (bookings_fingerprint).
--
-- Cheap "has anything changed?" check for the admin dashboard, replacing
-- Supabase Realtime (see 20261207_30). The dashboard calls this every 15s
-- while visible and only reloads the page when the value changes, so the
-- page behaves as it did with Realtime (reloads only on booking changes),
-- just up to 15 seconds later.
--
-- Covers every column the dashboard shows, so any insert, delete, status
-- change, move or attendance mark changes the result. Limited to classes
-- from 14 days ago onwards (everything the overview and the current
-- timetable week show) so it stays ~1 ms as booking history grows.
-- Read-only and security invoker: RLS decides which bookings the caller sees.

create or replace function public.bookings_fingerprint(p_studio_id uuid)
returns text
language sql
stable
security invoker
set search_path to ''
as $$
  select md5(coalesce(string_agg(
           b.id::text || b.status::text || b.date::text || b.schedule_id::text
             || coalesce(b.attendance_status, '') || coalesce(b.profile_id::text, ''),
           ',' order by b.id), ''))
    from public.bookings b
   where b.studio_id = p_studio_id
     and b.date >= current_date - 14
$$;

revoke all on function public.bookings_fingerprint(uuid) from public, anon;
grant execute on function public.bookings_fingerprint(uuid) to authenticated;
