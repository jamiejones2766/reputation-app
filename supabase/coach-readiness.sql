-- REPutation training app: nightly numbers that only the coach sees, for athletes who are better off without them.
-- Run once, after readiness.sql and garmin-sync.sql. Safe to publish: it holds no personal data and no keys.
-- It's off for everyone until you switch an athlete on:
--   update public.profiles set coach_readiness = true
--   where id = (select id from auth.users where email = 'name@example.com');
-- They still have to agree to share their Garmin data, and stopping still deletes the numbers straight away.

begin;

alter table public.profiles add column coach_readiness boolean not null default false;

-- Can this athlete's nights be stored? Yes if they've agreed, and either they or only the coach will see them
create or replace function private.readiness_on(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = target and (sees_readiness or coach_readiness) and garmin_consent_at is not null);
$$;

-- Can this athlete reach their own nights? Only if their Readiness tab is on
create function private.readiness_own(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = target and sees_readiness and garmin_consent_at is not null);
$$;
revoke execute on function private.readiness_own(uuid) from public, anon;
grant execute on function private.readiness_own(uuid) to authenticated;

alter policy "read own readiness, coach reads all" on public.readiness
  using ((select private.is_coach()) or (athlete_id = (select auth.uid()) and private.readiness_own(athlete_id)));
alter policy "add readiness, own or coach" on public.readiness
  with check (((athlete_id = (select auth.uid()) and private.readiness_own(athlete_id)) or (select private.is_coach())) and private.readiness_on(athlete_id));
alter policy "change readiness, own or coach" on public.readiness
  using ((athlete_id = (select auth.uid()) and private.readiness_own(athlete_id)) or (select private.is_coach()))
  with check (((athlete_id = (select auth.uid()) and private.readiness_own(athlete_id)) or (select private.is_coach())) and private.readiness_on(athlete_id));

commit;

notify pgrst, 'reload schema';
