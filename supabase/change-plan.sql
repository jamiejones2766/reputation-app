-- REPutation training app: lets the coach change a plan from the dashboard, and undo it.
-- Run once, after schema.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data and no keys. It doesn't change any plan when you run it.

begin;

-- The plan as it was before each change. Only the coach can read it. Goes when the plan or athlete is deleted.
create table public.plan_history (
  id          bigint generated always as identity primary key,
  plan_id     uuid not null references public.plans (id) on delete cascade,
  data        jsonb not null,
  replaced_at timestamptz not null default now()
);
create index on public.plan_history (plan_id, id);
alter table public.plan_history enable row level security;
revoke all on public.plan_history from public, anon, authenticated;
grant select on public.plan_history to authenticated;
create policy "coach reads plan history" on public.plan_history for select to authenticated
  using ((select private.is_coach()));

-- Coach only. plan_was is the plan the coach was looking at: if it has changed since, nothing is saved.
-- Sessions that already have a log or a video must stay exactly as they are, in the same place,
-- because saved weights are stored by session ID and exercise position.
create function public.change_plan(target_plan uuid, plan_was jsonb, plan_now jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare old jsonb; wk jsonb; dy jsonb; l record; spot text[];
begin
  if not private.is_coach() then
    raise exception 'Only the coach can change a plan' using errcode = '42501';
  end if;
  select data into old from public.plans where id = target_plan for update;
  if old is null then raise exception 'No plan with that id'; end if;
  if plan_was is distinct from old then raise exception 'The plan has changed since you opened it'; end if;

  if plan_now is null or jsonb_typeof(plan_now) <> 'array' or jsonb_array_length(plan_now) <> jsonb_array_length(old)
     or char_length(plan_now::text) > 300000 then
    raise exception 'That is not a valid plan';
  end if;
  for wk in select * from jsonb_array_elements(plan_now) loop
    if jsonb_typeof(wk -> 'd') is distinct from 'array' or jsonb_array_length(wk -> 'd') <> 7 then
      raise exception 'Every week needs seven days';
    end if;
    for dy in select * from jsonb_array_elements(wk -> 'd') loop
      if jsonb_typeof(dy) <> 'array' or jsonb_array_length(dy) not between 1 and 10 then
        raise exception 'Every day needs between 1 and 10 sessions';
      end if;
    end loop;
  end loop;

  for l in select sid from public.logs where plan_id = target_plan and (saved_at is not null or clips <> '[]'::jsonb) loop
    spot := array[
      (substring(l.sid from '^w([0-9]+)-')::int - 1)::text, 'd',
      (array_position(array['mon','tue','wed','thu','fri','sat','sun'], split_part(l.sid, '-', 2)) - 1)::text,
      split_part(l.sid, '-', 3)];
    if (old #> spot) is distinct from (plan_now #> spot) then
      raise exception 'Already logged: %', l.sid;
    end if;
  end loop;

  insert into public.plan_history (plan_id, data) values (target_plan, old);
  update public.plans set data = plan_now where id = target_plan;
end;
$$;

revoke execute on function public.change_plan(uuid, jsonb, jsonb) from public, anon;
grant  execute on function public.change_plan(uuid, jsonb, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
