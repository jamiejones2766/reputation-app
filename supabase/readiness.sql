-- REPutation training app: nightly numbers for the Readiness tab (sleep, resting heart rate and HRV).
-- Run once, after schema.sql and garmin-consent.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data and no keys. It's off for everyone until you switch an athlete on:
--   update public.profiles set sees_readiness = true
--   where id = (select id from auth.users where email = 'name@example.com');

begin;

alter table public.profiles add column sees_readiness boolean not null default false;

create table public.readiness (
  id          bigint generated always as identity primary key,
  athlete_id  uuid not null references public.profiles (id) on delete cascade,
  day         date not null,                                               -- the morning they woke up
  sleep_min   smallint check (sleep_min between 0 and 1440),
  sleep_score smallint check (sleep_score between 0 and 100),
  rhr         smallint check (rhr between 20 and 150),
  hrv         smallint check (hrv between 1 and 400),
  unique (athlete_id, day)
);

alter table public.readiness enable row level security;
revoke all on public.readiness from public, anon, authenticated;
grant select on public.readiness to authenticated;
grant insert (athlete_id, day, sleep_min, sleep_score, rhr, hrv),
      update (athlete_id, day, sleep_min, sleep_score, rhr, hrv)
  on public.readiness to authenticated;

-- Is this athlete switched on, and have they agreed to their Garmin data being used?
create function private.readiness_on(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = target and sees_readiness and garmin_consent_at is not null);
$$;
revoke execute on function private.readiness_on(uuid) from public, anon;
grant execute on function private.readiness_on(uuid) to authenticated;

-- Athletes reach only their own. The coach reaches everyone's. Nobody else gets anything.
create policy "read own readiness, coach reads all" on public.readiness for select to authenticated
  using ((select private.is_coach()) or (athlete_id = (select auth.uid()) and private.readiness_on(athlete_id)));

create policy "add readiness, own or coach" on public.readiness for insert to authenticated
  with check ((athlete_id = (select auth.uid()) or (select private.is_coach())) and private.readiness_on(athlete_id));

create policy "change readiness, own or coach" on public.readiness for update to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()))
  with check ((athlete_id = (select auth.uid()) or (select private.is_coach())) and private.readiness_on(athlete_id));

-- When someone stops sharing their Garmin data, their numbers are deleted from the app straight away
create function private.forget_readiness() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.readiness where athlete_id = new.id;
  return new;
end;
$$;
revoke execute on function private.forget_readiness() from public;
create trigger profiles_forget_readiness after update of garmin_consent_at on public.profiles
  for each row when (old.garmin_consent_at is not null and new.garmin_consent_at is null)
  execute function private.forget_readiness();

commit;

notify pgrst, 'reload schema';
