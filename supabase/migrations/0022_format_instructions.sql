-- 0022: decision and format notices say what comes next.
-- Stage 1 (acceptance) says the poster/oral decision follows shortly.
-- Stage 2: oral presenters submit PowerPoint slides one month before day 1;
-- poster presenters bring their printed poster on the day.

create or replace function release_decision(p_decision uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d decisions; s submissions; e event_settings; v_to text; v_body text; v_msg text; v_staged boolean;
begin
  select * into d from decisions where id = p_decision for update;
  select * into s from submissions where id = d.submission_id;
  select * into e from event_settings where id = 1;
  if d.state = 'sent' then return; end if;
  if d.state <> 'approved' or d.approved_revision is distinct from d.revision then
    raise exception 'This decision has not been finalized.' using errcode = 'P0001'; end if;
  if d.version <> s.current_version then raise exception 'The abstract changed after the decision.' using errcode = 'P0001'; end if;
  if s.status <> 'submitted' then raise exception 'This submission is no longer active.' using errcode = 'P0001'; end if;
  -- Staged only when there is a format to send later.
  v_staged := e.staged_notices and format_label(d.outcome) is not null;

  v_msg := d.author_message || case when coalesce(btrim(d.ce_author_note), '') <> ''
                                    then E'\n\nNote from the Chief Editor:\n' || d.ce_author_note else '' end;
  update decisions set state = 'sent', author_message = v_msg, sent_by = auth.uid(), sent_at = now(), updated_at = now(),
    confirm_deadline = case when is_accepted(outcome) then coalesce(confirm_deadline, e.confirm_deadline) end,
    format_sent_at = case when is_accepted(outcome) and not v_staged then now() end,
    decision_message = coalesce(decision_message, make_decision_message(submission_id, outcome, true))
  where id = d.id returning * into d;
  update submissions set review_state = 'sent', updated_at = now() where id = s.id;

  select email into v_to from profiles where id = s.owner;
  v_body := coalesce(nullif(btrim(d.author_email), ''),
    make_decision_message(s.id, d.outcome, not v_staged)
    || case when coalesce(btrim(d.author_message), '') <> '' then E'\n\nReviewer feedback:\n' || d.author_message else '' end);
  if is_accepted(d.outcome) then
    v_body := v_body || format(E'\n\nPlease confirm or decline your presentation in the student portal by %s.', fmt_et(d.confirm_deadline - interval '1 minute'))
      || case when coalesce(btrim(d.author_email), '') <> '' then ''
           when v_staged
           then E'\n\nFurther details on whether you will give a poster presentation or an oral presentation will be communicated to you shortly, followed by the date, time and room of your presentation.'
           else E'\n\nThe date, time and room of your presentation will be sent in a separate notice.' end
      || case when e.registration_url is not null then E'\nRegistration: ' || e.registration_url else '' end
      || E'\nPresenter materials instructions are on the Presenter Information page.';
  end if;
  perform queue_notification('decision_released', d.id, v_to,
    format('[%s] Decision for %s: %s', e.short_name, s.ref, case when is_accepted(d.outcome) then 'Accepted' when d.outcome = 'waitlisted' then 'Waitlisted' else 'Not accepted' end),
    v_body);
  perform audit('decision_sent', 'decision', d.id::text, jsonb_build_object('outcome', d.outcome, 'revision', d.revision, 'staged', v_staged));
end $$;
revoke all on function release_decision(uuid) from public, anon, authenticated;

create or replace function release_format(p_decision uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare d decisions; s submissions; e event_settings;
begin
  select * into d from decisions where id = p_decision for update;
  select * into s from submissions where id = d.submission_id;
  select * into e from event_settings where id = 1;
  if d.state <> 'sent' or d.format_sent_at is not null or format_label(d.outcome) is null
     or d.response = 'declined' or s.status <> 'submitted' then return false; end if;
  update decisions set format_sent_at = now(), updated_at = now() where id = d.id;
  perform queue_notification('format_released', d.id, (select email from profiles where id = s.owner),
    format('[%s] Presentation format for %s: %s', e.short_name, s.ref, format_label(d.outcome)),
    make_decision_message(s.id, d.outcome, true)
      || case d.outcome
           when 'accepted_poster' then format(E'\n\nYou will present a poster. Please print your poster and bring it with you on the day of your presentation (%s). Poster size and printing guidance are on the Presenter Information page.',
             case when e.day2 is not null and e.day2 <> e.day1 then to_char(e.day1, 'FMMonth FMDD') || '–' || to_char(e.day2, 'FMDD, YYYY') else to_char(e.day1, 'FMMonth FMDD, YYYY') end)
           else format(E'\n\nYou will give an oral presentation. Please submit your presentation slides in PowerPoint format (.pptx) no later than %s, one month before the conference. Slide and timing guidance are on the Presenter Information page.',
             to_char(e.day1 - interval '1 month', 'FMMonth FMDD, YYYY')) end
      || case when d.response is null then format(E'\n\nIf you have not yet confirmed, please confirm or decline in the student portal by %s.', fmt_et(d.confirm_deadline - interval '1 minute')) else '' end
      || E'\n\nThe date, time and room of your presentation will follow in a separate notice.');
  perform audit('format_sent', 'decision', d.id::text, jsonb_build_object('outcome', d.outcome));
  return true;
end $$;
