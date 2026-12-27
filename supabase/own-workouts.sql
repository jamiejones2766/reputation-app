-- REPutation training app: workouts athletes add themselves.
-- Run once, after schema.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data and no keys. It doesn't touch plans or logs.

begin;

create table public.own_workouts (
  id          uuid primary key,                                            -- made by the app, so a retry never adds it twice
  athlete_id  uuid not null references public.profiles (id) on delete cascade,
  day         date not null,
  kind        text not null check (kind in ('run', 'class', 'strength', 'other')),
  title       text not null check (char_length(title) between 1 and 120),
  minutes     smallint check (minutes between 1 and 1440),
  effort      smallint check (effort between 1 and 10),
  notes       text not null default '' check (char_length(notes) <= 2000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.own_workouts (athlete_id, day);
create trigger own_workouts_touch before update on public.own_workouts for each row execute function private.touch();

-- Same rules as logs: athletes reach only their own, the coach can read everything, nobody else gets anything.
alter table public.own_workouts enable row level security;
revoke all on public.own_workouts from public, anon, authenticated;
grant select, delete on public.own_workouts to authenticated;
grant insert (id, athlete_id, day, kind, title, minutes, effort, notes),
      update (id, athlete_id, day, kind, title, minutes, effort, notes)
  on public.own_workouts to authenticated;

create policy "read own workouts, coach reads all" on public.own_workouts for select to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()));

create policy "add own workouts after consent" on public.own_workouts for insert to authenticated
  with check (athlete_id = (select auth.uid()) and (select private.has_consented()));

create policy "change own workouts after consent" on public.own_workouts for update to authenticated
  using (athlete_id = (select auth.uid()))
  with check (athlete_id = (select auth.uid()) and (select private.has_consented()));

create policy "delete own workouts" on public.own_workouts for delete to authenticated
  using (athlete_id = (select auth.uid()));

commit;

notify pgrst, 'reload schema';
