-- Complete review and decision pipeline. Safe to run more than once.
--
-- 1. Chief Editor feedback loop. The Chief Editor reads the reviewer's review and
--    sends feedback with a decision (Accept for Poster, Accept for Oral Presentation,
--    or Reject). The reviewer either clicks "Accept the Chief Editor's decision",
--    which makes it final, or revises the review and resubmits. Every round of
--    feedback is kept, so the Chief Editor sees earlier notes on a resubmitted review.
-- 2. The decision message is generated automatically from the outcome
--    ("accepted for Poster Presentation", "accepted for Oral Presentation", "not accepted").
-- 3. Staged author notices, as TRB does: first the decision (accepted or not),
--    then the presentation format (poster or oral), then the date, time and room.
--    event_settings.staged_notices = false sends decision and format in one email.
-- 4. Automatic release: a pg_cron job releases every finalized decision once the
--    decision date (decisions_release_at, Feb 19 2027 9 AM ET) arrives, and the
--    presentation formats once formats_release_at arrives (if set).
-- 5. Status board: "mine" also covers papers the Chief Editor decided or gave feedback on.

-- ---------- Schema ----------
alter table decisions add column if not exists decision_message text;
alter table decisions add column if not exists ce_proposed_outcome text;
alter table decisions add column if not exists format_sent_at timestamptz;
alter table decisions add column if not exists schedule_sent_at timestamptz;
alter table decisions add column if not exists pres_day date;
alter table decisions add column if not exists pres_start time;
alter table decisions add column if not exists pres_end time;
alter table decisions add column if not exists pres_room text;

alter table event_settings add column if not exists staged_notices boolean not null default true;
alter table event_settings add column if not exists formats_release_at timestamptz;

create table if not exists decision_feedback (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null references decisions(id) on delete cascade,
  revision int not null,
  ce_id uuid,
  note text not null,
  proposed_outcome text,
  resolution text check (resolution in ('accepted','revised')),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists decision_feedback_decision on decision_feedback(decision_id, created_at);
alter table decision_feedback enable row level security;  -- read only through the functions below

create or replace view public_settings as
  select name, short_name, tagline, venue, venue_detail, day1, day2, call_opens, deadline, late_enabled, late_opens, late_closes,
         decisions_release_at, confirm_deadline, word_limit, registration_url, materials_url, mailbox, accessibility_contact,
         topics_pdf_url, now() as server_now, staged_notices, formats_release_at
  from event_settings where id = 1;

-- ---------- Generated decision message ----------
create or replace function format_label(o text) returns text
language sql immutable set search_path = '' as $$
  select case o when 'accepted_poster' then 'Poster Presentation' when 'accepted_oral' then 'Oral Presentation' end
$$;

-- p_with_format = false gives the first-stage wording (accepted, format to follow).
create or replace function make_decision_message(p_sub uuid, p_outcome text, p_with_format boolean default true)
returns text language plpgsql stable security definer set search_path = public as $$
declare s submissions; e event_settings; v_title text;
begin
  select * into s from submissions where id = p_sub;
  select * into e from event_settings where id = 1;
  select title into v_title from submission_versions where submission_id = s.id and version = s.current_version;
  if is_accepted(p_outcome) then
    return format('Congratulations! Your abstract %s, "%s", has been accepted for %s at the %s (%s).',
      s.ref, coalesce(v_title, ''),
      case when p_with_format and format_label(p_outcome) is not null then format_label(p_outcome) else 'presentation' end,
      e.name, e.short_name);
  elsif p_outcome = 'waitlisted' then
    return format('Your abstract %s, "%s", has been placed on the waitlist for the %s (%s). We will contact you if a presentation slot opens.',
      s.ref, coalesce(v_title, ''), e.name, e.short_name);
  else
    return format('Thank you for submitting your abstract %s, "%s", to the %s (%s). After careful review, we regret that it has not been accepted for presentation.',
      s.ref, coalesce(v_title, ''), e.name, e.short_name);
  end if;
end $$;

-- Whenever a decision becomes final (or its outcome changes while final), regenerate the message.
create or replace function decisions_set_message() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.state = 'approved' and new.outcome is not null
     and (tg_op = 'INSERT' or old.state is distinct from 'approved' or old.outcome is distinct from new.outcome or new.decision_message is null) then
    new.decision_message := make_decision_message(new.submission_id, new.outcome, true);
  end if;
  return new;
end $$;
drop trigger if exists decisions_set_message on decisions;
create trigger decisions_set_message before insert or update on decisions
  for each row execute function decisions_set_message();

-- ---------- Chief Editor sends feedback (with a decision) to the reviewer ----------
create or replace function ce_send_feedback(p_decision uuid, p_outcome text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions; a review_assignments; s submissions; v_out text;
begin
  if not has_role('chief_editor') then raise exception 'Chief Editor role required' using errcode = '42501'; end if;
  select * into d from decisions where id = p_decision for update;
  if d.id is null then raise exception 'Not found' using errcode = '42501'; end if;
  select * into a from review_assignments where id = d.assignment_id;
  select * into s from submissions where id = d.submission_id;
  if d.state <> 'awaiting_ce' then raise exception 'This review is not waiting for the Chief Editor.' using errcode = 'P0001'; end if;
  if a.reviewer_id = auth.uid() then raise exception 'The Chief Editor and reviewer must be different people.' using errcode = 'P0001'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'Write your feedback for the reviewer.' using errcode = 'P0001'; end if;
  v_out := coalesce(nullif(p_outcome, ''), d.outcome);
  if v_out not in ('accepted_poster','accepted_oral','declined') then
    raise exception 'Choose Accept for Poster, Accept for Oral Presentation, or Reject.' using errcode = 'P0001'; end if;

  insert into decision_feedback(decision_id, revision, ce_id, note, proposed_outcome)
  values (d.id, d.revision, auth.uid(), left(btrim(p_note), 4000), v_out);
  update decisions set state = 'changes_requested', ce_proposed_outcome = v_out, ce_comment = left(btrim(p_note), 4000),
    ce_id = auth.uid(), ce_at = now(), updated_at = now()
  where id = d.id;
  update submissions set review_state = 'changes_requested' where id = s.id;

  perform queue_notification('ce_feedback', d.id, (select email from profiles where id = a.reviewer_id),
    format('[MASTC 2027] Chief Editor feedback on your review: %s', s.ref),
    format(E'The Chief Editor has reviewed your review of abstract %s.\n\nChief Editor''s decision: %s\n\nFeedback:\n%s\n\nSign in to the staff workspace (Reviews tab). Click "Accept the Chief Editor''s decision" to make it final, or revise your review and submit it again.',
      s.ref, case v_out when 'accepted_poster' then 'Accept for Poster Presentation' when 'accepted_oral' then 'Accept for Oral Presentation' else 'Reject' end,
      btrim(p_note)));
  perform audit('ce_feedback', 'decision', d.id::text, jsonb_build_object('proposed', v_out, 'recommended', d.outcome));
  return jsonb_build_object('ok', true);
end $$;

-- Old "send back" entry point now records feedback the same way (keeps the reviewer's outcome).
create or replace function ce_decide(p_decision uuid, p_approve boolean, p_comment text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if p_approve then raise exception 'Use the final decision buttons.' using errcode = 'P0001'; end if;
  return ce_send_feedback(p_decision, null, p_comment);
end $$;

-- ---------- Reviewer accepts the Chief Editor's decision: it becomes final ----------
create or replace function reviewer_accept_feedback(p_assignment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment); d decisions; s submissions; v_released boolean := false;
begin
  select * into d from decisions where assignment_id = a.id and state = 'changes_requested' for update;
  select * into s from submissions where id = a.submission_id;
  if d.id is null then raise exception 'There is no Chief Editor feedback waiting for you on this abstract.' using errcode = 'P0001'; end if;
  if d.ce_proposed_outcome is null then raise exception 'The Chief Editor did not set a decision. Revise your review and submit it again.' using errcode = 'P0001'; end if;
  if a.version <> s.current_version then raise exception 'The abstract changed; this assignment is out of date.' using errcode = 'P0001'; end if;
  if coalesce(btrim(d.author_message), '') = '' then raise exception 'Write your review first.' using errcode = 'P0001'; end if;

  update decisions set outcome = ce_proposed_outcome, recommended_outcome = coalesce(recommended_outcome, d.outcome),
    revision = revision + 1, approved_revision = revision + 1, state = 'approved', updated_at = now()
  where id = d.id returning * into d;
  update decision_feedback set resolution = 'accepted', resolved_at = now() where decision_id = d.id and resolution is null;
  update submissions set review_state = 'approved' where id = s.id;
  perform audit('reviewer_accepted_feedback', 'decision', d.id::text, jsonb_build_object('final', d.outcome));

  if release_open() or d.kind <> 'initial' then
    perform release_decision(d.id);
    v_released := true;
  end if;

  if d.ce_id is not null then
    perform queue_notification('reviewer_accepted', d.id, (select email from profiles where id = d.ce_id),
      format('[MASTC 2027] Reviewer accepted your decision: %s', s.ref),
      format(E'The reviewer accepted your decision on abstract %s. It is now final.\n\n%s\n\n%s',
        s.ref, d.decision_message,
        case when v_released then 'The author has been notified.' else 'It will be released to the author automatically on the decision date.' end));
  end if;
  return jsonb_build_object('ok', true, 'released', v_released, 'message', d.decision_message);
end $$;

-- Resubmitting a revised review closes the open feedback round.
create or replace function submit_recommendation(p_assignment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment); d decisions; s submissions; errs jsonb := '{}'; v_again boolean;
begin
  select * into d from decisions where assignment_id = a.id and state in ('draft','changes_requested') for update;
  select * into s from submissions where id = a.submission_id;
  if d.id is null then raise exception 'Save your review first.' using errcode = 'P0001'; end if;
  if a.version <> s.current_version then raise exception 'The abstract changed; this assignment is out of date.' using errcode = 'P0001'; end if;
  if d.outcome is null then errs := errs || '{"outcome":"Choose Accept or Reject."}';
  elsif d.outcome = 'accepted' then errs := errs || '{"format":"Choose Poster or Oral presentation."}'; end if;
  if coalesce(btrim(d.author_message), '') = '' then errs := errs || '{"author_message":"Write your review."}'; end if;
  if errs <> '{}' then return jsonb_build_object('ok', false, 'errors', errs); end if;
  v_again := d.state = 'changes_requested';

  update decisions set state = 'awaiting_ce', recommended_outcome = outcome, ce_proposed_outcome = null,
    revision = revision + 1, updated_at = now() where id = d.id;
  update decision_feedback set resolution = 'revised', resolved_at = now() where decision_id = d.id and resolution is null;
  update submissions set review_state = 'awaiting_ce' where id = a.submission_id;
  perform notify_role('chief_editor', 'awaiting_ce', d.id,
    format('[MASTC 2027] %s: %s', case when v_again then 'Revised review ready for your decision' else 'Review ready for your decision' end, s.ref),
    format(E'A reviewer %s %s for abstract %s.\n\nSign in to the staff workspace (Chief Editor tab) to read the review and make the final decision.',
      case when v_again then 'revised the review and now recommends' else 'recommended' end,
      case d.outcome when 'accepted_poster' then 'ACCEPT (poster)' when 'accepted_oral' then 'ACCEPT (oral presentation)' else 'REJECT' end, s.ref));
  perform audit('recommendation_submitted', 'decision', d.id::text, jsonb_build_object('outcome', d.outcome, 'resubmitted', v_again));
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Stage 1: the decision ----------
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
  v_body := make_decision_message(s.id, d.outcome, not v_staged)
    || case when coalesce(btrim(d.author_message), '') <> '' then E'\n\nReviewer feedback:\n' || d.author_message else '' end;
  if is_accepted(d.outcome) then
    v_body := v_body || format(E'\n\nPlease confirm or decline your presentation in the student portal by %s.', fmt_et(d.confirm_deadline - interval '1 minute'))
      || case when v_staged
           then E'\n\nWhat happens next: we will send a separate notice telling you whether you will present a poster or give an oral presentation, followed by the date, time and room of your presentation.'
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

-- ---------- Stage 2: poster or oral ----------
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
           when 'accepted_poster' then E'\n\nYou will present a poster. Poster size and printing guidance are on the Presenter Information page.'
           else E'\n\nYou will give an oral presentation. Slide and timing guidance are on the Presenter Information page.' end
      || case when d.response is null then format(E'\n\nIf you have not yet confirmed, please confirm or decline in the student portal by %s.', fmt_et(d.confirm_deadline - interval '1 minute')) else '' end
      || E'\n\nThe date, time and room of your presentation will follow in a separate notice.');
  perform audit('format_sent', 'decision', d.id::text, jsonb_build_object('outcome', d.outcome));
  return true;
end $$;
revoke all on function release_format(uuid) from public, anon, authenticated;

-- ---------- Stage 3: date, time and room ----------
create or replace function release_schedule(p_decision uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare d decisions; s submissions; e event_settings;
begin
  select * into d from decisions where id = p_decision for update;
  select * into s from submissions where id = d.submission_id;
  select * into e from event_settings where id = 1;
  if d.state <> 'sent' or d.format_sent_at is null or d.schedule_sent_at is not null or d.pres_day is null
     or d.response = 'declined' or s.status <> 'submitted' then return false; end if;
  update decisions set schedule_sent_at = now(), updated_at = now() where id = d.id;
  perform queue_notification('schedule_released', d.id, (select email from profiles where id = s.owner),
    format('[%s] Your presentation time and place: %s', e.short_name, s.ref),
    format(E'Here are the details for your %s of abstract %s.\n\nDate: %s\nTime: %s\nRoom: %s\nVenue: %s, %s\n\nPlease arrive at least 15 minutes early. Presenter guidance is on the Presenter Information page.',
      lower(format_label(d.outcome)), s.ref,
      to_char(d.pres_day, 'FMDay, FMMonth FMDD, YYYY'),
      coalesce(to_char(d.pres_day + d.pres_start, 'FMHH12:MI AM') || coalesce(' to ' || to_char(d.pres_day + d.pres_end, 'FMHH12:MI AM'), '') || ' ET', 'to be announced'),
      coalesce(nullif(btrim(d.pres_room), ''), 'to be announced'), e.venue, e.venue_detail));
  perform audit('schedule_sent', 'decision', d.id::text, jsonb_build_object('day', d.pres_day, 'start', d.pres_start, 'room', d.pres_room));
  return true;
end $$;
revoke all on function release_schedule(uuid) from public, anon, authenticated;

-- Chief Editor (or admin) sets the presentation slot. Changing a slot already sent re-sends it.
create or replace function set_presentation_slot(p_decision uuid, p_day date, p_start time, p_end time, p_room text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions;
begin
  if not (has_role('chief_editor') or is_admin()) then raise exception 'Chief Editor role required' using errcode = '42501'; end if;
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

create or replace function ce_send_formats()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if not has_role('chief_editor') then raise exception 'Chief Editor role required' using errcode = '42501'; end if;
  for r in select id from decisions where state = 'sent' and format_sent_at is null and format_label(outcome) is not null loop
    if release_format(r.id) then n := n + 1; end if;
  end loop;
  return jsonb_build_object('ok', true, 'sent', n);
end $$;

create or replace function ce_send_schedules()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if not has_role('chief_editor') then raise exception 'Chief Editor role required' using errcode = '42501'; end if;
  for r in select id from decisions where state = 'sent' and format_sent_at is not null and schedule_sent_at is null and pres_day is not null loop
    if release_schedule(r.id) then n := n + 1; end if;
  end loop;
  return jsonb_build_object('ok', true, 'sent', n);
end $$;

-- ---------- Automatic release (pg_cron) ----------
create or replace function auto_release()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; e event_settings; n_dec int := 0; n_fmt int := 0;
begin
  select * into e from event_settings where id = 1;
  if release_open() then
    for r in select d.id from decisions d join submissions s on s.id = d.submission_id
             where d.state = 'approved' and d.approved_revision = d.revision and s.status = 'submitted' and d.version = s.current_version loop
      begin
        perform release_decision(r.id); n_dec := n_dec + 1;
      exception when others then
        perform audit('auto_release_failed', 'decision', r.id::text, jsonb_build_object('error', sqlerrm));
      end;
    end loop;
  end if;
  if e.staged_notices and e.formats_release_at is not null and now() >= e.formats_release_at then
    for r in select id from decisions where state = 'sent' and format_sent_at is null and format_label(outcome) is not null loop
      if release_format(r.id) then n_fmt := n_fmt + 1; end if;
    end loop;
  end if;
  if n_dec + n_fmt > 0 then
    perform audit('auto_release', 'event', '1', jsonb_build_object('decisions', n_dec, 'formats', n_fmt));
  end if;
  return jsonb_build_object('decisions', n_dec, 'formats', n_fmt);
end $$;
revoke all on function auto_release() from public, anon, authenticated;

create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'auto-release-decisions';
select cron.schedule('auto-release-decisions', '*/15 * * * *', $$ select public.auto_release() $$);

-- ---------- Queues ----------
create or replace function feedback_history(p_decision uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('note', f.note, 'proposed_outcome', f.proposed_outcome, 'revision', f.revision,
    'resolution', f.resolution, 'resolved_at', f.resolved_at, 'created_at', f.created_at,
    'by', (select coalesce(display_name, email) from profiles where id = f.ce_id)) order by f.created_at), '[]')
  from decision_feedback f where f.decision_id = p_decision
$$;
revoke all on function feedback_history(uuid) from public, anon, authenticated;

create or replace function reviewer_queue()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'assignment_id', a.id, 'submission_id', a.submission_id, 'ref', s.ref, 'version', a.version,
    'due_date', a.due_date, 'assigned_at', a.created_at,
    'packet', packet(a.submission_id, a.version, (select blind_review from event_settings where id = 1)),
    'review', (select to_jsonb(r) - 'assignment_id' from reviews r where r.assignment_id = a.id),
    'decision', (select jsonb_build_object('id', d.id, 'state', d.state, 'outcome', d.outcome, 'author_message', d.author_message,
                  'recommended_outcome', d.recommended_outcome, 'ce_comment', d.ce_comment, 'ce_author_note', d.ce_author_note,
                  'ce_proposed_outcome', d.ce_proposed_outcome, 'decision_message', d.decision_message,
                  'history', feedback_history(d.id),
                  'decline_rationale', d.decline_rationale, 'kind', d.kind, 'revision', d.revision,
                  'approved_revision', d.approved_revision, 'sent_at', d.sent_at, 'confirm_deadline', d.confirm_deadline)
                 from decisions d where d.assignment_id = a.id and d.state <> 'invalidated' order by d.created_at desc limit 1),
    'screening', s.screening,
    'clarification', (select to_jsonb(c) from clarifications c where c.submission_id = s.id and c.cancelled_at is null order by created_at desc limit 1)
  ) order by a.due_date, a.created_at), '[]')
  from review_assignments a join submissions s on s.id = a.submission_id
  where a.reviewer_id = auth.uid() and a.state = 'active' and has_role('reviewer')
$$;

create or replace function ce_queue()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'decision_id', d.id, 'ref', s.ref, 'state', d.state, 'outcome', d.outcome, 'recommended_outcome', coalesce(d.recommended_outcome, d.outcome),
    'author_message', d.author_message, 'decline_rationale', d.decline_rationale, 'revision', d.revision, 'kind', d.kind,
    'ce_comment', d.ce_comment, 'ce_author_note', d.ce_author_note, 'ce_at', d.ce_at, 'sent_at', d.sent_at,
    'ce_proposed_outcome', d.ce_proposed_outcome, 'decision_message', d.decision_message, 'mine', d.ce_id = auth.uid(),
    'history', feedback_history(d.id),
    'format_sent_at', d.format_sent_at, 'schedule_sent_at', d.schedule_sent_at, 'response', d.response,
    'pres_day', d.pres_day, 'pres_start', d.pres_start, 'pres_end', d.pres_end, 'pres_room', d.pres_room,
    'confirm_deadline', d.confirm_deadline, 'updated_at', d.updated_at, 'own_assignment', a.reviewer_id = auth.uid(),
    'reviewer', (select coalesce(display_name, email) from profiles where id = a.reviewer_id),
    'packet', packet(s.id, d.version, false),
    'review', (select to_jsonb(r) - 'assignment_id' from reviews r where r.assignment_id = a.id),
    'screening', s.screening
  ) order by d.state <> 'awaiting_ce', d.state <> 'approved', d.updated_at desc), '[]')
  from decisions d join review_assignments a on a.id = d.assignment_id join submissions s on s.id = d.submission_id
  where has_role('chief_editor') and d.state in ('awaiting_ce','changes_requested','approved','sent')
$$;

-- ---------- Status board: "mine" = assigned to me as reviewer, or decided / given feedback by me as Chief Editor ----------
create or replace function status_board()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (has_role('reviewer') or has_role('chief_editor') or has_role('track_chair') or has_role('admin')) then
    raise exception 'Not permitted' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(x order by x->>'ref' nulls last), '[]') from (
    select jsonb_build_object(
      'id', s.id, 'ref', s.ref, 'title', coalesce(v.title, s.draft->>'title'), 'track_id', s.track_id,
      'status', s.status, 'review_state', s.review_state, 'submitted_at', s.submitted_at,
      'reviewer', (select coalesce(display_name, email) from profiles where id = a.reviewer_id),
      'mine', coalesce(a.reviewer_id = auth.uid(), false),
      'mine_ce', coalesce(d.ce_id = auth.uid(), false) or exists (select 1 from decision_feedback f where f.decision_id = d.id and f.ce_id = auth.uid()),
      'due_date', a.due_date,
      'review_done', d.state in ('awaiting_ce','approved','sent'),
      'with_reviewer', d.state = 'changes_requested',
      'ce_feedback', d.state = 'changes_requested' and d.ce_proposed_outcome is not null,
      'review_at', case when d.state in ('awaiting_ce','approved','sent') then d.updated_at end,
      'recommended', coalesce(d.recommended_outcome, case when d.state in ('awaiting_ce','approved','sent') then d.outcome end),
      'ce_done', d.state in ('approved','sent'),
      'ce_at', d.ce_at,
      'final', case when d.state in ('approved','sent') then d.outcome end,
      'sent_at', d.sent_at,
      'format_sent_at', d.format_sent_at,
      'schedule_sent_at', d.schedule_sent_at,
      'response', d.response) x
    from submissions s
    left join submission_versions v on v.submission_id = s.id and v.version = s.current_version
    left join review_assignments a on a.submission_id = s.id and a.state = 'active'
    left join lateral (select * from decisions dd where dd.submission_id = s.id and dd.state <> 'invalidated'
                       order by dd.created_at desc limit 1) d on true
    where s.status <> 'draft') t);
end $$;

-- ---------- Author view: the format and slot appear only once each notice is sent ----------
create or replace function my_submission(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s submissions; r jsonb;
begin
  select * into s from submissions where id = p_id;
  if s.id is null or s.owner <> auth.uid() then raise exception 'Not found' using errcode = '42501'; end if;
  select jsonb_build_object(
    'id', s.id, 'ref', s.ref, 'status', author_status(s), 'editable', is_editable(s),
    'draft', s.draft, 'draft_updated_at', s.draft_updated_at, 'version', s.current_version,
    'submitted_at', s.submitted_at, 'updated_at', s.updated_at, 'deadline', applicable_deadline(s),
    'withdrawable', s.status <> 'withdrawn' and not has_sent_decision(s.id),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('version', v.version, 'created_at', v.created_at, 'title', v.title, 'word_count', v.word_count, 'content', v.content) order by v.version desc), '[]') from submission_versions v where v.submission_id = s.id),
    'clarifications', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'message', c.message, 'due_at', c.due_at, 'allow_revision', c.allow_revision, 'response', c.response, 'responded_at', c.responded_at, 'created_at', c.created_at) order by c.created_at desc), '[]') from clarifications c where c.submission_id = s.id and c.cancelled_at is null),
    'decision', (select jsonb_build_object('id', d.id,
                   'outcome', case when is_accepted(d.outcome) and d.format_sent_at is null then 'accepted' else d.outcome end,
                   'headline', make_decision_message(s.id, d.outcome, d.format_sent_at is not null),
                   'message', d.author_message, 'sent_at', d.sent_at, 'format_sent_at', d.format_sent_at,
                   'schedule', case when d.schedule_sent_at is not null then jsonb_build_object('day', d.pres_day, 'start', d.pres_start, 'end', d.pres_end, 'room', d.pres_room) end,
                   'confirm_deadline', d.confirm_deadline, 'response', d.response, 'responded_at', d.responded_at, 'kind', d.kind)
                 from decisions d where d.submission_id = s.id and d.state = 'sent' order by d.sent_at desc limit 1)
  ) into r;
  return r;
end $$;

grant execute on function
  ce_send_feedback(uuid, text, text), reviewer_accept_feedback(uuid), set_presentation_slot(uuid, date, time, time, text),
  ce_send_formats(), ce_send_schedules(), format_label(text)
to authenticated;
revoke all on function make_decision_message(uuid, text, boolean) from public, anon, authenticated;

-- Fill the message for decisions already final.
update decisions set decision_message = make_decision_message(submission_id, outcome, true)
 where state in ('approved','sent') and decision_message is null and outcome is not null;
