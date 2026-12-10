-- 0023: one "presentation details" email from the organizer replaces the separate
-- format and schedule notices. Oral: date, time, venue/room, session, PowerPoint
-- deadline. Poster: date, time, venue/room, zone, poster number, bring the poster.

alter table decisions add column if not exists pres_zone text;
alter table decisions add column if not exists poster_number text;
alter table decisions add column if not exists pres_session text;

drop function if exists set_presentation_slot(uuid, date, time, time, text);
create or replace function set_presentation_slot(p_decision uuid, p_day date, p_start time, p_end time, p_room text,
  p_zone text default null, p_poster_no text default null, p_session text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions;
begin
  if not is_admin() then raise exception 'Organizer role required' using errcode = '42501'; end if;
  select * into d from decisions where id = p_decision for update;
  if d.id is null or d.state <> 'sent' or not is_accepted(d.outcome) then raise exception 'Only released acceptances can be scheduled.' using errcode = 'P0001'; end if;
  if p_day is not null and p_end is not null and p_start is not null and p_end <= p_start then raise exception 'The end time must be after the start time.' using errcode = 'P0001'; end if;
  update decisions set pres_day = p_day, pres_start = p_start, pres_end = p_end, pres_room = nullif(btrim(p_room), ''),
    pres_zone = nullif(btrim(p_zone), ''), poster_number = nullif(btrim(p_poster_no), ''), pres_session = nullif(btrim(p_session), ''),
    schedule_sent_at = case when (pres_day, pres_start, pres_end, pres_room, pres_zone, poster_number, pres_session)
        is not distinct from (p_day, p_start, p_end, nullif(btrim(p_room), ''), nullif(btrim(p_zone), ''), nullif(btrim(p_poster_no), ''), nullif(btrim(p_session), ''))
      then schedule_sent_at end,
    updated_at = now()
  where id = d.id;
  perform audit('slot_set', 'decision', d.id::text, jsonb_build_object('day', p_day, 'start', p_start, 'end', p_end, 'room', p_room, 'zone', p_zone, 'poster_number', p_poster_no, 'session', p_session));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function set_presentation_slot(uuid, date, time, time, text, text, text, text) to authenticated;

create or replace function release_schedule(p_decision uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare d decisions; s submissions; e event_settings; v_title text; v_oral boolean; v_body text;
begin
  select * into d from decisions where id = p_decision for update;
  select * into s from submissions where id = d.submission_id;
  select * into e from event_settings where id = 1;
  if d.state <> 'sent' or not is_accepted(d.outcome) or format_label(d.outcome) is null or d.schedule_sent_at is not null or d.pres_day is null
     or d.response = 'declined' or s.status <> 'submitted' then return false; end if;
  select title into v_title from submission_versions where submission_id = s.id and version = s.current_version;
  v_oral := d.outcome = 'accepted_oral';
  update decisions set schedule_sent_at = now(), format_sent_at = coalesce(format_sent_at, now()), updated_at = now() where id = d.id;
  v_body := format(E'Dear Author,\n\nWe are pleased to confirm that your abstract %s, "%s", will be presented as a%s at the %s (%s). Here are your presentation details.\n\nDate: %s\nTime: %s\nVenue: %s, %s, %s',
      s.ref, coalesce(v_title, ''), case when v_oral then 'n Oral Presentation' else ' Poster Presentation' end, e.name, e.short_name,
      to_char(d.pres_day, 'FMDay, FMMonth FMDD, YYYY'),
      coalesce(to_char(d.pres_day + d.pres_start, 'FMHH12:MI AM') || coalesce(' to ' || to_char(d.pres_day + d.pres_end, 'FMHH12:MI AM'), '') || ' ET', 'to be announced'),
      coalesce(nullif(btrim(d.pres_room), ''), 'room to be announced'), e.venue, e.venue_detail)
    || case when v_oral
         then coalesce(E'\nSession: ' || d.pres_session, '')
           || format(E'\n\nPlease submit your presentation slides in PowerPoint format (.pptx) no later than %s, and arrive at least 15 minutes before your session.',
                     to_char(e.day1 - interval '1 month', 'FMMonth FMDD, YYYY'))
         else coalesce(E'\nZone: ' || d.pres_zone, '') || coalesce(E'\nPoster number: ' || d.poster_number, '')
           || E'\n\nPlease print your poster and bring it with you on the day. Set it up at your zone and poster number before the session begins.' end
    || case when d.response is null then format(E'\n\nIf you have not yet confirmed, please confirm or decline in the author portal by %s.', fmt_et(d.confirm_deadline - interval '1 minute')) else '' end
    || E'\n\nPresenter guidance is on the Presenter Information page. We look forward to seeing you at the conference.\n\nBest regards,\n' || e.short_name || ' Organizing Committee';
  perform queue_notification('schedule_released', d.id, (select email from profiles where id = s.owner),
    format('[%s] Your presentation details: %s (%s)', e.short_name, s.ref, format_label(d.outcome)), v_body);
  perform audit('schedule_sent', 'decision', d.id::text, jsonb_build_object('day', d.pres_day, 'start', d.pres_start, 'room', d.pres_room, 'zone', d.pres_zone, 'poster_number', d.poster_number));
  return true;
end $$;
revoke all on function release_schedule(uuid) from public, anon, authenticated;

create or replace function ce_send_schedules()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if not is_admin() then raise exception 'Organizer role required' using errcode = '42501'; end if;
  for r in select id from decisions where state = 'sent' and schedule_sent_at is null and pres_day is not null loop
    if release_schedule(r.id) then n := n + 1; end if;
  end loop;
  return jsonb_build_object('ok', true, 'sent', n);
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
      'pres_day', d.pres_day, 'pres_start', d.pres_start, 'pres_end', d.pres_end, 'pres_room', d.pres_room,
      'pres_zone', d.pres_zone, 'poster_number', d.poster_number, 'pres_session', d.pres_session) x
    from decisions d join submissions s on s.id = d.submission_id
    left join submission_versions v on v.submission_id = s.id and v.version = s.current_version
    where d.state = 'sent' and is_accepted(d.outcome)) t);
end $$;

-- The author's portal shows zone, poster number and session with the schedule.
do $m$
declare src text := pg_get_functiondef('my_submission(uuid)'::regprocedure);
begin
  if position('''zone''' in src) = 0 then
    execute replace(src, $r$'room', d.pres_room)$r$,
      $r$'room', d.pres_room, 'zone', d.pres_zone, 'poster_number', d.poster_number, 'session', d.pres_session)$r$);
  end if;
end $m$;

-- Paper status (reviewers, Chief Editors, organizers) shows the presentation
-- details once the organizer has sent them.
do $m$
declare src text := pg_get_functiondef('status_board()'::regprocedure);
begin
  if position('''pres_zone''' in src) = 0 then
    execute replace(src, $r$'schedule_sent_at', d.schedule_sent_at,$r$,
      $r$'schedule_sent_at', d.schedule_sent_at,
      'pres', case when d.schedule_sent_at is not null then jsonb_build_object('day', d.pres_day, 'start', d.pres_start, 'end', d.pres_end,
        'room', d.pres_room, 'pres_zone', d.pres_zone, 'poster_number', d.poster_number, 'session', d.pres_session) end,$r$);
  end if;
end $m$;
