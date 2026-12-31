-- REPutation training app: the Food tab. Run once, after schema.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data and no keys.
-- It's off for everyone until the coach switches an athlete on in the dashboard, and nothing is stored until they agree.

begin;

-- One row per athlete the coach has ever switched on. Targets are for a normal day, and can be left empty
create table public.food_settings (
  id          bigint generated always as identity primary key,
  athlete_id  uuid not null unique references public.profiles (id) on delete cascade,
  is_on       boolean not null default false,
  agreed_at   timestamptz,                                       -- empty means they haven't agreed, or have changed their mind
  kcal        smallint check (kcal between 1000 and 8000),
  protein     smallint check (protein between 20 and 500),
  carbs       smallint check (carbs between 20 and 1500),
  fat         smallint check (fat between 10 and 400)
);

create table public.food_entries (
  id          uuid primary key default gen_random_uuid(),
  athlete_id  uuid not null references public.profiles (id) on delete cascade,
  day         date not null,
  at          text check (at ~ '^[0-2][0-9]:[0-5][0-9]$'),       -- empty when it was added on a later day
  name        text not null check (char_length(name) between 1 and 160),
  amount      numeric(7,1) not null check (amount > 0),
  unit        text not null default '' check (unit in ('g', 'ml', '')),  -- empty means things you count, like eggs
  kcal        integer not null check (kcal between 0 and 20000),
  protein     integer not null check (protein between 0 and 5000),
  carbs       integer not null check (carbs between 0 and 5000),
  fat         integer not null check (fat between 0 and 5000),
  base        jsonb not null check (jsonb_typeof(base) = 'object' and char_length(base::text) <= 300),  -- the amount and numbers it's scaled from
  confidence  text not null default 'medium' check (confidence in ('high', 'medium', 'low')),
  note        text not null default '' check (char_length(note) <= 500),
  check_note  text not null default '' check (char_length(check_note) <= 300),  -- why the numbers look odd, until they're checked
  phrase      text not null default '' check (char_length(phrase) <= 300),      -- what was typed
  source      text not null default '' check (source in ('', 'label', 'stated', 'saved', 'web', 'photo', 'estimate')),  -- where the numbers came from
  source_url  text not null default '' check (source_url = '' or (source_url like 'https://%' and char_length(source_url) <= 500)),
  created_at  timestamptz not null default now()
);
create index food_entries_day on public.food_entries (athlete_id, day);

-- The type of day, and whether everything was logged. done is empty when nobody has said
create table public.food_days (
  id          bigint generated always as identity primary key,
  athlete_id  uuid not null references public.profiles (id) on delete cascade,
  day         date not null,
  kind        text check (kind in ('rest', 'normal', 'hard', 'carbload')),      -- empty means it comes from the plan
  done        boolean,
  unique (athlete_id, day)
);

-- Phrases typed before, so typing one again needs no AI
create table public.food_saved (
  id          bigint generated always as identity primary key,
  athlete_id  uuid not null references public.profiles (id) on delete cascade,
  phrase      text not null check (char_length(phrase) between 1 and 300),
  items       jsonb not null check (jsonb_typeof(items) = 'array' and char_length(items::text) <= 10000),
  unique (athlete_id, phrase)
);

-- How many times each person has used the AI today, so a fault can't run up a bill
create table private.food_calls (
  athlete_id  uuid not null references public.profiles (id) on delete cascade,
  day         date not null,
  n           integer not null,
  primary key (athlete_id, day)
);

alter table public.food_settings enable row level security;
alter table public.food_entries  enable row level security;
alter table public.food_days     enable row level security;
alter table public.food_saved    enable row level security;
revoke all on public.food_settings, public.food_entries, public.food_days, public.food_saved from public, anon, authenticated;
revoke all on private.food_calls from public, anon, authenticated;

-- Switched on by the coach, and agreed to by the athlete
create function private.food_ok(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.food_settings s join public.profiles p on p.id = s.athlete_id
                 where s.athlete_id = target and s.is_on and s.agreed_at is not null and p.consent_at is not null);
$$;
revoke execute on function private.food_ok(uuid) from public, anon;
grant execute on function private.food_ok(uuid) to authenticated;

-- Settings are read only here. They change through the two functions below
grant select on public.food_settings to authenticated;
create policy "read own food settings, coach reads all" on public.food_settings for select to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()));

-- Athletes reach only their own food, and only while it's on. The coach can read it but not change it
grant select, delete on public.food_entries, public.food_days, public.food_saved to authenticated;
grant insert (id, athlete_id, day, at, name, amount, unit, kcal, protein, carbs, fat, base, confidence, note, check_note, phrase, source, source_url),
      update (id, athlete_id, day, at, name, amount, unit, kcal, protein, carbs, fat, base, confidence, note, check_note, phrase, source, source_url)
  on public.food_entries to authenticated;
grant insert (athlete_id, day, kind, done), update (athlete_id, day, kind, done) on public.food_days to authenticated;
grant insert (athlete_id, phrase, items), update (athlete_id, phrase, items) on public.food_saved to authenticated;

do $$
declare t text;
begin
  foreach t in array array['food_entries', 'food_days', 'food_saved'] loop
    execute format('create policy "read own, coach reads all" on public.%I for select to authenticated
      using ((select private.is_coach()) or (athlete_id = (select auth.uid()) and (select private.food_ok(auth.uid()))))', t);
    execute format('create policy "add own" on public.%I for insert to authenticated
      with check (athlete_id = (select auth.uid()) and (select private.food_ok(auth.uid())))', t);
    execute format('create policy "change own" on public.%I for update to authenticated
      using (athlete_id = (select auth.uid()) and (select private.food_ok(auth.uid())))
      with check (athlete_id = (select auth.uid()) and (select private.food_ok(auth.uid())))', t);
    execute format('create policy "delete own" on public.%I for delete to authenticated
      using (athlete_id = (select auth.uid()) and (select private.food_ok(auth.uid())))', t);
  end loop;
end;
$$;

-- Coach only: switch Food on or off for one athlete, and set their targets. Switching it off keeps what they've logged
create function public.set_food(target uuid, turn_on boolean, new_kcal integer, new_protein integer, new_carbs integer, new_fat integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_coach() then raise exception 'Only the coach can change this' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = target and role = 'athlete') then raise exception 'No athlete with that id'; end if;
  insert into public.food_settings (athlete_id, is_on, kcal, protein, carbs, fat)
    values (target, turn_on, new_kcal, new_protein, new_carbs, new_fat)
    on conflict (athlete_id) do update
    set is_on = excluded.is_on, kcal = excluded.kcal, protein = excluded.protein, carbs = excluded.carbs, fat = excluded.fat;
end;
$$;

-- The athlete's own answer. Saying no deletes everything they've logged here
create function public.set_food_consent(agree boolean) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); done timestamptz;
begin
  if agree then
    update public.food_settings set agreed_at = coalesce(agreed_at, now())
    where athlete_id = me and is_on and private.has_consented() returning agreed_at into done;
    if done is null then raise exception 'Food is not switched on for you' using errcode = '42501'; end if;
    return done;
  end if;
  update public.food_settings set agreed_at = null where athlete_id = me;
  delete from public.food_entries where athlete_id = me;
  delete from public.food_days where athlete_id = me;
  delete from public.food_saved where athlete_id = me;
  return null;
end;
$$;

-- The server function asks this before each use of the AI. False means they've reached today's limit
create function public.food_call() returns boolean
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); used integer;
begin
  if me is null or not private.food_ok(me) then raise exception 'Food is not switched on for you' using errcode = '42501'; end if;
  insert into private.food_calls as c (athlete_id, day, n) values (me, current_date, 1)
    on conflict (athlete_id, day) do update set n = c.n + 1 returning c.n into used;
  delete from private.food_calls where athlete_id = me and day < current_date;
  return used <= 80;
end;
$$;

revoke execute on function public.set_food(uuid, boolean, integer, integer, integer, integer), public.set_food_consent(boolean), public.food_call() from public, anon;
grant  execute on function public.set_food(uuid, boolean, integer, integer, integer, integer), public.set_food_consent(boolean), public.food_call() to authenticated;

commit;

notify pgrst, 'reload schema';

select 'Food is ready' as done;
