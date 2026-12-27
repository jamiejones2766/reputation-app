-- REPutation training app: coaching agreements that each athlete reads and agrees to in the app.
-- Run once, after schema.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data, no agreement wording and no keys.

begin;

create table public.agreements (
  id           uuid primary key default gen_random_uuid(),
  athlete_id   uuid not null references public.profiles (id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 150),
  body         text not null check (char_length(body) between 50 and 40000),   -- plain text with simple headings, lists and tables
  pays         boolean not null,                                               -- it asks the athlete to pay
  starts_soon  boolean not null,                                               -- coaching starts inside the 14 days they have to change their mind
  sent_at      timestamptz not null default now(),
  agreed_at    timestamptz,
  agreed_name  text check (char_length(agreed_name) between 2 and 100),        -- the name they typed
  asked_early  boolean not null default false,                                 -- they asked for coaching to start inside the 14 days
  check ((agreed_at is null) = (agreed_name is null))
);
create unique index agreements_one_waiting on public.agreements (athlete_id) where agreed_at is null;

-- Read only from the app: an athlete sees their own, the coach sees all. Nobody can write to the table directly.
alter table public.agreements enable row level security;
revoke all on public.agreements from public, anon, authenticated;
grant select on public.agreements to authenticated;
create policy "read own agreements, coach reads all" on public.agreements for select to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()));

-- Coach only: send an agreement. It replaces one that's still waiting, and never touches one that's been agreed.
create function public.send_agreement(target uuid, new_title text, new_body text, new_pays boolean, new_starts_soon boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare made uuid;
begin
  if not private.is_coach() then raise exception 'Only the coach can send an agreement' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = target and role = 'athlete') then raise exception 'No athlete with that id'; end if;
  delete from public.agreements where athlete_id = target and agreed_at is null;
  insert into public.agreements (athlete_id, title, body, pays, starts_soon)
    values (target, new_title, new_body, new_pays, new_starts_soon) returning id into made;
  return made;
end;
$$;

-- Coach only: take back one that hasn't been agreed yet
create function public.withdraw_agreement(target uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_coach() then raise exception 'Only the coach can take back an agreement' using errcode = '42501'; end if;
  delete from public.agreements where id = target and agreed_at is null;
  return found;
end;
$$;

-- Athlete only, once, and only for the exact wording they were shown (changed wording gets a new id)
create function public.agree_to(target uuid, typed_name text, early boolean) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare done timestamptz;
begin
  update public.agreements set agreed_at = now(), agreed_name = btrim(typed_name), asked_early = early
  where id = target and athlete_id = (select auth.uid()) and agreed_at is null and (early or not starts_soon)
  returning agreed_at into done;
  if done is null then raise exception 'That agreement is not waiting for you' using errcode = '42501'; end if;
  return done;
end;
$$;

revoke execute on function public.send_agreement(uuid, text, text, boolean, boolean), public.withdraw_agreement(uuid), public.agree_to(uuid, text, boolean) from public, anon;
grant  execute on function public.send_agreement(uuid, text, text, boolean, boolean), public.withdraw_agreement(uuid), public.agree_to(uuid, text, boolean) to authenticated;

commit;

notify pgrst, 'reload schema';

select 'Agreements are ready' as done;
