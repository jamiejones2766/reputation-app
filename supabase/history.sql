-- REPutation training app: training from before the app (past lifts and runs), shown in the Progress tab.
-- Run once, after readiness.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data and no keys. Only athletes switched on with sees_readiness can use it.

begin;

create table public.history (
  id          bigint generated always as identity primary key,
  athlete_id  uuid not null references public.profiles (id) on delete cascade,
  kind        text not null check (kind in ('lift', 'run')),
  day         date not null,
  name        text not null check (char_length(name) between 1 and 120),
  done        text check (char_length(done) <= 150),                       -- lifts: "80" or "80 / 80 / 85", like a log
  in_kg       boolean not null default true,                               -- false when done is reps, not weight
  km          real check (km between 0 and 300),
  mins        real check (mins between 0 and 2880),
  hr          smallint check (hr between 30 and 230),
  watts       smallint check (watts between 0 and 1000),
  unique (athlete_id, kind, day, name)
);

alter table public.history enable row level security;
revoke all on public.history from public, anon, authenticated;
grant select, delete on public.history to authenticated;
grant insert (athlete_id, kind, day, name, done, in_kg, km, mins, hr, watts),
      update (athlete_id, kind, day, name, done, in_kg, km, mins, hr, watts)
  on public.history to authenticated;

-- Runs come from Garmin, so they also need the athlete's Garmin consent
create function private.history_on(target uuid, what text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = target and sees_readiness and consent_at is not null
    and (what = 'lift' or garmin_consent_at is not null));
$$;
revoke execute on function private.history_on(uuid, text) from public, anon;
grant execute on function private.history_on(uuid, text) to authenticated;

-- Athletes reach only their own. The coach reaches everyone's. Nobody else gets anything.
create policy "read own history, coach reads all" on public.history for select to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()));

create policy "add history, own or coach" on public.history for insert to authenticated
  with check ((athlete_id = (select auth.uid()) or (select private.is_coach())) and private.history_on(athlete_id, kind));

create policy "change history, own or coach" on public.history for update to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()))
  with check ((athlete_id = (select auth.uid()) or (select private.is_coach())) and private.history_on(athlete_id, kind));

create policy "delete history, own or coach" on public.history for delete to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()));

-- When someone stops sharing their Garmin data, their imported runs go too
create function private.forget_runs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.history where athlete_id = new.id and kind = 'run';
  return new;
end;
$$;
revoke execute on function private.forget_runs() from public;
create trigger profiles_forget_runs after update of garmin_consent_at on public.profiles
  for each row when (old.garmin_consent_at is not null and new.garmin_consent_at is null)
  execute function private.forget_runs();

commit;

notify pgrst, 'reload schema';

select 'History is ready' as done;
