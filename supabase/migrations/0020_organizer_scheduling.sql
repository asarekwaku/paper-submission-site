-- 0020: scheduling (date, time, room) and screening are organizer-only.
-- Organizers get a schedule queue; Chief Editors keep decisions and formats.

create or replace function set_presentation_slot(p_decision uuid, p_day date, p_start time, p_end time, p_room text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions;
begin
  if not is_admin() then raise exception 'Organizer role required' using errcode = '42501'; end if;
  select * into d from decisions where id = p_decision for update;
  if d.id is null or d.state <> 'sent' or not is_accepted(d.outcome) then raise exception 'Only released acceptances can be scheduled.' using errcode = 'P0001'; end if;
  if p_day is not null and p_end is not null and p_start is not null and p_end <= p_start then raise exception 'The end time must be after the start time.' using errcode = 'P0001'; end if;
  update decisions set pres_day = p_day, pres_start = p_start, pres_end = p_end, pres_room = nullif(btrim(p_room), ''),
    schedule_sent_at = case when (pres_day, pres_start, pres_end, pres_room) is not distinct from (p_day, p_start, p_end, nullif(btrim(p_room), ''))
                            then schedule_sent_at end,
    updated_at = now()
  where id = d.id;
  perform audit('slot_set', 'decision', d.id::text, jsonb_build_object('day', p_day, 'start', p_start, 'end', p_end, 'room', p_room));
  return jsonb_build_object('ok', true);
end $$;

create or replace function ce_send_schedules()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if not is_admin() then raise exception 'Organizer role required' using errcode = '42501'; end if;
  for r in select id from decisions where state = 'sent' and format_sent_at is not null and schedule_sent_at is null and pres_day is not null loop
    if release_schedule(r.id) then n := n + 1; end if;
  end loop;
  return jsonb_build_object('ok', true, 'sent', n);
end $$;

create or replace function record_screening(p_sub uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Not permitted' using errcode = '42501'; end if;
  update submissions set screening = jsonb_build_object(
    'eligible', (p->>'eligible')::boolean, 'in_scope', (p->>'in_scope')::boolean, 'duplicate', (p->>'duplicate')::boolean,
    'outcome', case when p->>'outcome' in ('clear','flagged') then p->>'outcome' else 'flagged' end,
    'reason', left(p->>'reason', 2000), 'by', auth.uid(), 'at', now())
  where id = p_sub;
  perform audit('screened', 'submission', p_sub::text, p);
  return jsonb_build_object('ok', true);
end $$;

create or replace function schedule_queue()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Organizer role required' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(x order by x->>'ref'), '[]') from (
    select jsonb_build_object(
      'decision_id', d.id, 'ref', s.ref, 'title', coalesce(v.title, s.draft->>'title'), 'track_id', s.track_id,
      'outcome', d.outcome, 'presenters', v.content->>'presenter_name', 'sent_at', d.sent_at,
      'format_sent_at', d.format_sent_at, 'schedule_sent_at', d.schedule_sent_at, 'response', d.response,
      'pres_day', d.pres_day, 'pres_start', d.pres_start, 'pres_end', d.pres_end, 'pres_room', d.pres_room) x
    from decisions d join submissions s on s.id = d.submission_id
    left join submission_versions v on v.submission_id = s.id and v.version = s.current_version
    where d.state = 'sent' and is_accepted(d.outcome)) t);
end $$;
grant execute on function schedule_queue() to authenticated;
