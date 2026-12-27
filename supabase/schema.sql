-- REPutation training app: tables, security rules and video storage.
-- Run once in Supabase: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data and no keys.

begin;

-- ---------- Tables ----------

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 80),
  role        text not null default 'athlete' check (role in ('athlete', 'coach')),
  consent_at  timestamptz,
  created_at  timestamptz not null default now()
);

create table public.plans (
  id          uuid primary key default gen_random_uuid(),
  athlete_id  uuid not null references public.profiles (id) on delete cascade,
  block       text not null,                                               -- like "Jan 2027"
  start_date  date not null check (extract(isodow from start_date) = 1),   -- a Monday
  data        jsonb not null check (jsonb_typeof(data) = 'array'),         -- the W array: weeks > days > sessions
  settings    jsonb not null default '{}' check (jsonb_typeof(settings) = 'object'),  -- intro, run goal, baselines
  created_at  timestamptz not null default now(),
  unique (athlete_id, start_date),
  unique (id, athlete_id)
);

-- One row per athlete, per plan, per session. plan_id is there because session IDs
-- like w1-wed-1 repeat in every block: without it, February would overwrite January.
create table public.logs (
  id          bigint generated always as identity primary key,
  athlete_id  uuid not null references public.profiles (id) on delete cascade,
  plan_id     uuid not null,
  sid         text not null check (sid ~ '^w[0-9]{1,2}-(mon|tue|wed|thu|fri|sat|sun)-[0-9]$'),
  week        smallint,
  title       text check (char_length(title) <= 200),
  weights     jsonb not null default '{}' check (jsonb_typeof(weights) = 'object' and char_length(weights::text) <= 5000),
  effort      smallint check (effort between 1 and 10),
  niggle      smallint check (niggle between 0 and 10),
  notes       text check (char_length(notes) <= 2000),
  score       text check (char_length(score) <= 40),
  clips       jsonb not null default '[]' check (jsonb_typeof(clips) = 'array' and char_length(clips::text) <= 20000),
  saved_at    timestamptz,                                                 -- empty when only a video was uploaded
  updated_at  timestamptz not null default now(),
  unique (athlete_id, plan_id, sid),
  -- a log can only point at a plan that belongs to the same athlete
  foreign key (plan_id, athlete_id) references public.plans (id, athlete_id) on delete cascade
);

-- ---------- Helpers the rules use (in a schema the API can't reach) ----------

create schema private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create function private.is_coach() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'coach');
$$;

create function private.has_consented() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and consent_at is not null);
$$;

create function private.touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end;
$$;
create trigger logs_touch before update on public.logs for each row execute function private.touch();

-- ---------- Row level security ----------

alter table public.profiles enable row level security;
alter table public.plans    enable row level security;
alter table public.logs     enable row level security;

-- Start from nothing, then allow only what the app needs.
revoke all on public.profiles, public.plans, public.logs from public, anon, authenticated;
grant select on public.profiles, public.plans, public.logs to authenticated;
grant insert (athlete_id, plan_id, sid, week, title, weights, effort, niggle, notes, score, clips, saved_at),
      update (athlete_id, plan_id, sid, week, title, weights, effort, niggle, notes, score, clips, saved_at)
  on public.logs to authenticated;

create policy "read own profile, coach reads all" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_coach()));

create policy "read own plans, coach reads all" on public.plans for select to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()));

create policy "read own logs, coach reads all" on public.logs for select to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()));

create policy "add own logs after consent" on public.logs for insert to authenticated
  with check (athlete_id = (select auth.uid()) and (select private.has_consented()));

create policy "change own logs after consent" on public.logs for update to authenticated
  using (athlete_id = (select auth.uid()))
  with check (athlete_id = (select auth.uid()) and (select private.has_consented()));

-- ---------- Actions the app can call ----------

-- Saves the time she ticks the consent box. Nobody can edit profiles directly, so nobody can change their own role.
create function public.give_consent() returns timestamptz
language sql security definer set search_path = '' as $$
  update public.profiles set consent_at = coalesce(consent_at, now())
  where id = (select auth.uid()) returning consent_at;
$$;

-- Coach only: removes an athlete's login, profile, plans and logs. The app deletes the videos first,
-- and this refuses to run while any are left.
create function public.delete_athlete(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_coach() then
    raise exception 'Only the coach can delete an athlete' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = target and role = 'athlete') then
    raise exception 'No athlete with that id';
  end if;
  if exists (select 1 from storage.objects
             where bucket_id = 'form-videos' and (storage.foldername(name))[1] = target::text) then
    raise exception 'Delete the videos first';
  end if;
  delete from auth.users where id = target;   -- profile, plans and logs go with it
end;
$$;

revoke execute on function public.give_consent(), public.delete_athlete(uuid) from public, anon;
grant  execute on function public.give_consent(), public.delete_athlete(uuid) to authenticated;
revoke execute on all functions in schema private from public;
grant  execute on function private.is_coach(), private.has_consented() to authenticated;

-- ---------- Form videos: private, 50 MB each, under {athlete_id}/{sid}/ ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('form-videos', 'form-videos', false, 52428800, array['video/*', 'image/*']);

create policy "form videos: read own, coach reads all" on storage.objects for select to authenticated
  using (bucket_id = 'form-videos'
         and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.is_coach())));

create policy "form videos: add own after consent" on storage.objects for insert to authenticated
  with check (bucket_id = 'form-videos'
              and (storage.foldername(name))[1] = (select auth.uid())::text
              and (select private.has_consented()));

create policy "form videos: coach can delete" on storage.objects for delete to authenticated
  using (bucket_id = 'form-videos' and (select private.is_coach()));

-- ---------- For you, in the SQL Editor only (the app can't call these) ----------

-- select private.add_person('name@example.com', 'Name');            an athlete
-- select private.add_person('you@example.com', 'JJ', 'coach');      you
create function private.add_person(p_email text, p_name text, p_role text default 'athlete') returns text
language plpgsql set search_path = '' as $$
declare uid uuid;
begin
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then
    raise exception 'No login for %. Add them first: Authentication > Users > Add user', p_email;
  end if;
  insert into public.profiles (id, name, role) values (uid, p_name, p_role)
    on conflict (id) do update set name = excluded.name, role = excluded.role;
  return p_name || ' is set up as ' || p_role;
end;
$$;

-- Adds a plan, or replaces the plan with the same start date (logs are kept).
create function private.add_plan(p_email text, p_block text, p_start date, p_settings jsonb, p_data jsonb) returns text
language plpgsql set search_path = '' as $$
declare uid uuid;
begin
  select p.id into uid from public.profiles p join auth.users u on u.id = p.id where lower(u.email) = lower(trim(p_email));
  if uid is null then raise exception 'Run add_person for % first', p_email; end if;
  insert into public.plans (athlete_id, block, start_date, settings, data) values (uid, p_block, p_start, p_settings, p_data)
    on conflict (athlete_id, start_date) do update
    set block = excluded.block, settings = excluded.settings, data = excluded.data;
  return p_block || ' plan saved';
end;
$$;
revoke execute on function private.add_person(text, text, text), private.add_plan(text, text, date, jsonb, jsonb) from public;

commit;
