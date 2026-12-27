-- REPutation training app: lets the coach clear watched videos to save space.
-- Run once, after schema.sql: SQL Editor > New query > paste all of this > Run.
-- Safe to publish: it holds no personal data and no keys. It doesn't delete anything when you run it.

begin;

-- Coach only. The app deletes the video file first, then calls this to mark it as removed in the log,
-- so the athlete sees that it's been watched. It refuses to run while the file is still there.
create function public.mark_clip_removed(target_athlete uuid, target_plan uuid, target_sid text, target_clip text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if not private.is_coach() then
    raise exception 'Only the coach can remove a video' using errcode = '42501';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'form-videos' and name = target_clip) then
    raise exception 'Delete the video first';
  end if;
  update public.logs l
  set clips = (select jsonb_agg(case when c.item ->> 'id' = target_clip
                                     then c.item || jsonb_build_object('removed', floor(extract(epoch from now()) * 1000)::bigint)
                                     else c.item end order by c.pos)
               from jsonb_array_elements(l.clips) with ordinality as c(item, pos))
  where l.athlete_id = target_athlete and l.plan_id = target_plan and l.sid = target_sid
    and l.clips @> jsonb_build_array(jsonb_build_object('id', target_clip))
  returning l.clips into result;
  if result is null then
    raise exception 'No video with that name in this log';
  end if;
  return result;
end;
$$;

revoke execute on function public.mark_clip_removed(uuid, uuid, text, text) from public, anon;
grant  execute on function public.mark_clip_removed(uuid, uuid, text, text) to authenticated;

commit;

notify pgrst, 'reload schema';
