-- REPutation training app: fetches new Garmin nights from athletedata by itself, each morning.
-- Run once, after readiness.sql and after the garmin-sync function is deployed.
-- Safe to publish: it holds no personal data and no private keys. The key below is the app's public one.
-- Someone's nights are only fetched if all of these are true: they have a row in private.garmin_links, their Readiness
-- tab is on, and they've agreed to share their Garmin data.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

begin;

-- Who each athlete is on athletedata, by the email they use there
create table private.garmin_links (
  athlete_id uuid primary key references public.profiles (id) on delete cascade,
  email      text not null unique check (email = lower(btrim(email)) and email like '%_@_%')
);

-- One-use tickets. The function needs one to see who to ask about, and to save
create table private.garmin_tickets (
  ticket  uuid primary key default gen_random_uuid(),
  made_at timestamptz not null default now(),
  used_at timestamptz,
  done_at timestamptz,
  whole   boolean not null default false          -- true: everyone, even if today's night is already in
);

-- How each run went. Counts and problem codes only
create table private.garmin_runs (
  at timestamptz not null default now(), asked int not null, saved int not null, problems text not null
);
revoke all on private.garmin_links, private.garmin_tickets, private.garmin_runs from public, anon, authenticated;

-- Starts a run
create function private.garmin_start(whole boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  delete from private.garmin_tickets where made_at < now() - interval '1 day';
  delete from private.garmin_runs where at < now() - interval '60 days';
  insert into private.garmin_tickets (whole) values (garmin_start.whole) returning ticket into t;
  perform net.http_post(
    url := 'https://cubngafwzinexsuuehfu.supabase.co/functions/v1/garmin-sync',
    body := jsonb_build_object('ticket', t),
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey', 'sb_publishable_i5ymaxJDN5mWzhQ5m77HwA_E52fsU8C'),
    timeout_milliseconds := 140000);
end;
$$;
revoke execute on function private.garmin_start(boolean) from public, anon, authenticated;

-- Lets the coach start a run now, at most once a minute
create function public.garmin_now() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(private.is_coach(), false) then raise exception 'Only the coach can do this' using errcode = '42501'; end if;
  if exists (select 1 from private.garmin_tickets where garmin_tickets.whole and made_at > now() - interval '1 minute') then raise exception 'Just asked. Try again in a minute'; end if;
  perform private.garmin_start(true);
end;
$$;

-- How the latest run went, for the coach
create function public.garmin_last_run() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(private.is_coach(), false) then raise exception 'Only the coach can do this' using errcode = '42501'; end if;
  return (select to_jsonb(r) from private.garmin_runs r order by r.at desc limit 1);
end;
$$;

-- The function hands in its ticket and gets who to ask about, and from which day
create function public.garmin_targets(ticket uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t private.garmin_tickets; now_day date := (now() at time zone 'Europe/London')::date;
begin
  update private.garmin_tickets g set used_at = now()
    where g.ticket = garmin_targets.ticket and g.used_at is null and g.made_at > now() - interval '10 minutes' returning * into t;
  if t.ticket is null then raise exception 'Not a valid ticket' using errcode = '42501'; end if;
  -- Two nights already stored are fetched again, in case Garmin has corrected them
  return coalesce((select jsonb_agg(jsonb_build_object('id', l.athlete_id, 'email', l.email, 'today', now_day,
      'since', greatest(now_day - 40, least(now_day - 2, coalesce((select max(r.day) from public.readiness r where r.athlete_id = l.athlete_id) - 2, now_day - 40)))) order by l.email)
    from private.garmin_links l where private.readiness_on(l.athlete_id)
      and (t.whole or not exists (select 1 from public.readiness r where r.athlete_id = l.athlete_id and r.day = now_day and r.sleep_min is not null and r.rhr is not null and r.hrv is not null))), '[]');
end;
$$;

-- Saves the nights. A missing number never wipes one that's already there
create function public.garmin_save(ticket uuid, nights jsonb, asked int, problems text) returns int
language plpgsql security definer set search_path = '' as $$
declare n int; found uuid;
begin
  update private.garmin_tickets g set done_at = now()
    where g.ticket = garmin_save.ticket and g.used_at is not null and g.done_at is null and g.made_at > now() - interval '10 minutes' returning g.ticket into found;
  if found is null then raise exception 'Not a valid ticket' using errcode = '42501'; end if;
  if jsonb_array_length(garmin_save.nights) > 500 then raise exception 'Too many nights'; end if;
  insert into public.readiness as old (athlete_id, day, sleep_min, sleep_score, rhr, hrv)
    select x.athlete_id, x.day, x.sleep_min, x.sleep_score, x.rhr, x.hrv
    from jsonb_to_recordset(garmin_save.nights) as x(athlete_id uuid, day date, sleep_min smallint, sleep_score smallint, rhr smallint, hrv smallint)
    where private.readiness_on(x.athlete_id) and exists (select 1 from private.garmin_links l where l.athlete_id = x.athlete_id)
      and x.day between (now() at time zone 'Europe/London')::date - 41 and (now() at time zone 'Europe/London')::date
  on conflict (athlete_id, day) do update set sleep_min = coalesce(excluded.sleep_min, old.sleep_min), sleep_score = coalesce(excluded.sleep_score, old.sleep_score),
    rhr = coalesce(excluded.rhr, old.rhr), hrv = coalesce(excluded.hrv, old.hrv);
  get diagnostics n = row_count;
  insert into private.garmin_runs (asked, saved, problems) values (greatest(0, garmin_save.asked), n, left(coalesce(garmin_save.problems, ''), 200));
  return n;
end;
$$;

revoke execute on function public.garmin_now(), public.garmin_last_run(), public.garmin_targets(uuid), public.garmin_save(uuid, jsonb, int, text) from public, anon, authenticated;
grant execute on function public.garmin_now(), public.garmin_last_run() to authenticated;
grant execute on function public.garmin_targets(uuid), public.garmin_save(uuid, jsonb, int, text) to anon;   -- useless without a ticket

commit;

notify pgrst, 'reload schema';

-- Half past the hour, 5 to 10am and 1pm UTC (an hour later on the clock in summer, so 8:30 and 10:30 are covered all year). Only asks about people whose night isn't in yet
select cron.schedule('garmin-nights', '30 5-10,13 * * *', 'select private.garmin_start(false)');
