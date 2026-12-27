-- REPutation training app: records whether an athlete agrees to JJ using their Garmin data.
-- Run once, after schema.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data and no keys. It doesn't collect any Garmin data.

begin;

-- When they agreed. Empty means they haven't, or they've since changed their mind.
alter table public.profiles add column garmin_consent_at timestamptz;

-- Each person can only change their own answer. Agreeing twice keeps the first date.
create function public.set_garmin_consent(agree boolean) returns timestamptz
language sql security definer set search_path = '' as $$
  update public.profiles
  set garmin_consent_at = case when agree then coalesce(garmin_consent_at, now()) end
  where id = (select auth.uid()) returning garmin_consent_at;
$$;

revoke execute on function public.set_garmin_consent(boolean) from public, anon;
grant  execute on function public.set_garmin_consent(boolean) to authenticated;

commit;

notify pgrst, 'reload schema';
