-- REPutation training app: a short weekly check-in from the athlete, with the coach's reply.
-- Run once, after schema.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data and no keys.

begin;

-- Whether this athlete is asked each Sunday. Off until the coach turns it on.
alter table public.profiles add column check_ins boolean not null default false;

create table public.check_ins (
  id             uuid primary key default gen_random_uuid(),
  athlete_id     uuid not null references public.profiles (id) on delete cascade,
  week           date not null check (extract(isodow from week) = 1),   -- the Monday of the week it's about
  sent_at        timestamptz not null default now(),
  answers        jsonb not null check (jsonb_typeof(answers) = 'array' and jsonb_array_length(answers) between 1 and 20 and octet_length(answers::text) < 30000),  -- each question as it was worded, with its answer
  reply          text check (char_length(btrim(reply)) between 1 and 4000),
  video          text check (char_length(video) <= 300),                  -- where JJ's video reply is kept in the private video store
  video_removed  boolean not null default false,                        -- deleted since, to save space
  replied_at     timestamptz,
  reply_seen_at  timestamptz,                                           -- when the athlete tapped "Got it"
  unique (athlete_id, week),
  check (replied_at is not null or (reply is null and video is null and not video_removed)),
  check (reply_seen_at is null or replied_at is not null)
);

-- Read only from the app: an athlete sees their own, the coach sees all. Nobody can write to the table directly.
alter table public.check_ins enable row level security;
revoke all on public.check_ins from public, anon, authenticated;
grant select on public.check_ins to authenticated;
create policy "read own check-ins, coach reads all" on public.check_ins for select to authenticated
  using (athlete_id = (select auth.uid()) or (select private.is_coach()));

create function private.uk_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Europe/London')::date $$;
revoke execute on function private.uk_today() from public, anon, authenticated;

-- Coach only: turn check-ins on or off for one athlete. Ones already sent are kept.
create function public.set_check_ins(target uuid, wanted boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_coach() then raise exception 'Only the coach can change this' using errcode = '42501'; end if;
  update public.profiles set check_ins = wanted where id = target and role = 'athlete';
  if not found then raise exception 'No athlete with that id'; end if;
  return wanted;
end;
$$;

-- Athlete only: one a week, from that week's Sunday until the Wednesday after
create function public.send_check_in(for_week date, new_answers jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare made uuid;
begin
  if not private.has_consented() or not exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'athlete' and check_ins) then
    raise exception 'Check-ins are not turned on for you' using errcode = '42501';
  end if;
  if private.uk_today() - for_week not between 6 and 9 then raise exception 'That check-in is not open'; end if;
  insert into public.check_ins (athlete_id, week, answers) values ((select auth.uid()), for_week, new_answers)
  on conflict (athlete_id, week) do nothing returning id into made;
  if made is null then raise exception 'Already sent'; end if;
  return made;
end;
$$;

-- Coach only: reply in words, with a video, or both. The video is uploaded first. Sending again replaces the last one. A changed reply shows as new to the athlete.
create function public.reply_check_in(target uuid, new_reply text, new_video text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare done timestamptz;
begin
  if not private.is_coach() then raise exception 'Only the coach can reply' using errcode = '42501'; end if;
  if nullif(btrim(new_reply), '') is null and new_video is null then raise exception 'Write a reply or add a video'; end if;
  if new_video is not null and not exists (
    select 1 from storage.objects o join public.check_ins c on c.id = target
    where o.bucket_id = 'form-videos' and o.name = new_video and o.name like c.athlete_id::text || '/replies/%') then raise exception 'No such video for this athlete'; end if;
  update public.check_ins set reply = nullif(btrim(new_reply), ''), video = new_video, video_removed = video_removed and new_video is null, replied_at = now(), reply_seen_at = null where id = target returning replied_at into done;
  if done is null then raise exception 'No check-in with that id'; end if;
  return done;
end;
$$;

-- Coach only: the app deletes the video file first, then calls this. It refuses while the file is still there.
create function public.remove_check_in_video(target uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_coach() then raise exception 'Only the coach can remove a video' using errcode = '42501'; end if;
  if exists (select 1 from storage.objects o join public.check_ins c on c.video = o.name where c.id = target and o.bucket_id = 'form-videos') then raise exception 'Delete the video first'; end if;
  update public.check_ins set video = null, video_removed = true where id = target and video is not null;
  return found;
end;
$$;

-- JJ's video replies sit in the athlete's own private folder, so only that athlete and the coach can watch them
create policy "form videos: coach adds replies" on storage.objects for insert to authenticated
  with check (bucket_id = 'form-videos' and (select private.is_coach())
              and (storage.foldername(name))[2] = 'replies' and array_length(storage.foldername(name), 1) = 2
              and exists (select 1 from public.profiles p where p.id::text = (storage.foldername(objects.name))[1] and p.role = 'athlete'));

-- Athlete only: they've read the reply they were shown (not one changed since)
create function public.seen_check_in_reply(target uuid, sent timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.check_ins set reply_seen_at = coalesce(reply_seen_at, now())
  where id = target and athlete_id = (select auth.uid()) and date_trunc('milliseconds', replied_at) = date_trunc('milliseconds', sent);
  return found;
end;
$$;

revoke execute on function public.set_check_ins(uuid, boolean), public.send_check_in(date, jsonb), public.reply_check_in(uuid, text, text), public.remove_check_in_video(uuid), public.seen_check_in_reply(uuid, timestamptz) from public, anon;
grant  execute on function public.set_check_ins(uuid, boolean), public.send_check_in(date, jsonb), public.reply_check_in(uuid, text, text), public.remove_check_in_video(uuid), public.seen_check_in_reply(uuid, timestamptz) to authenticated;

commit;

notify pgrst, 'reload schema';

select 'Check-ins are ready' as done;
