-- STATUS: APPLIED 2026-12-10 (birthday_payment_method).
--
-- Birthday treats have never been redeemable. The member site books them with
-- payment_method 'birthday', but add_birthday_feature (2026-03-25) created the
-- tokens table without adding that value to the enum, so every attempt fails
-- with 22P02. Nobody reached it until the /timetable 404 in the birthday link
-- was fixed on 2026-11-26.
--
-- Additive only: existing rows and code are unaffected. Postgres can't remove
-- an enum value again, but an unused one does nothing.
-- No app deploy needed: burn-public already sends this value.

alter type public.payment_method add value if not exists 'birthday';
