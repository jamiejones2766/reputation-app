-- REPutation training app: health checks that an athlete fills in before they can use the app.
-- Run once, after schema.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data and no keys.

begin;

create table public.health_checks (
  id           uuid primary key default gen_random_uuid(),
  athlete_id   uuid not null references public.profiles (id) on delete cascade,
  kind         text not null check (kind in ('short', 'full')),     -- the health check alone, or with the onboarding questions
  asked_at     timestamptz not null default now(),
  done_at      timestamptz,
  signed_name  text check (char_length(signed_name) between 2 and 100),
  answers      jsonb check (jsonb_typeof(answers) = 'array' and jsonb_array_length(answers) between 12 and 100 and octet_length(answers::text) < 100000),  -- each question as it was worded, with its answer
  seen_at      timestamptz,                                         -- when the coach marked it as dealt with
  check ((done_at is null) = (signed_name is null) and (done_at is null) = (answers is null)),
  check (seen_at is null or done_at is not null)
);
create unique index health_checks_one_waiting on public.health_checks (athlete_id) where done_at is null;

-- Read only from the app: an athlete sees their own, the coach sees all. Nobody can write to the table directly.
alter table public.health_checks enable row level security;
revoke all on public.health_checks from public, anon, authenticated;
grant select on public.health_checks to authenticated;
create policy "read own health checks, coach reads all" on public.health_checks for select to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()));

-- Coach only: ask an athlete to fill one in. It replaces one that's still waiting, and never touches one that's been sent.
create function public.ask_health_check(target uuid, new_kind text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare made uuid;
begin
  if not private.is_coach() then raise exception 'Only the coach can ask for a health check' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = target and role = 'athlete') then raise exception 'No athlete with that id'; end if;
  delete from public.health_checks where athlete_id = target and done_at is null;
  insert into public.health_checks (athlete_id, kind) values (target, new_kind) returning id into made;
  return made;
end;
$$;

-- Coach only: take back one that hasn't been filled in, which lets the athlete straight into the app
create function public.withdraw_health_check(target uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_coach() then raise exception 'Only the coach can take back a health check' using errcode = '42501'; end if;
  delete from public.health_checks where id = target and done_at is null;
  return found;
end;
$$;

-- Coach only: mark one as dealt with
create function public.seen_health_check(target uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare done timestamptz;
begin
  if not private.is_coach() then raise exception 'Only the coach can do that' using errcode = '42501'; end if;
  update public.health_checks set seen_at = coalesce(seen_at, now()) where id = target and done_at is not null returning seen_at into done;
  return done;
end;
$$;

-- Athlete only, once, and only after they've agreed to their health information being stored
create function public.send_health_check(target uuid, typed_name text, new_answers jsonb) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare done timestamptz;
begin
  update public.health_checks set done_at = now(), signed_name = btrim(typed_name), answers = new_answers
  where id = target and athlete_id = (select auth.uid()) and done_at is null and private.has_consented()
  returning done_at into done;
  if done is null then raise exception 'That health check is not waiting for you' using errcode = '42501'; end if;
  return done;
end;
$$;

revoke execute on function public.ask_health_check(uuid, text), public.withdraw_health_check(uuid), public.seen_health_check(uuid), public.send_health_check(uuid, text, jsonb) from public, anon;
grant  execute on function public.ask_health_check(uuid, text), public.withdraw_health_check(uuid), public.seen_health_check(uuid), public.send_health_check(uuid, text, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';

select 'Health checks are ready' as done;
