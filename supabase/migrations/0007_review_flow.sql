-- Simpler review flow.
--   Reviewer: reads the abstract (and the author's PDF, unless review is blind),
--             writes a review, and recommends Accept or Reject.
--   Chief Editor: reads the review, adds notes, and makes the final decision,
--             either accepting the reviewer's recommendation or overriding it.
--             The Chief Editor (not the reviewer) releases the decision to the author.
-- Safe to run more than once.

-- ---------- Outcomes: plain "accepted" joins the existing set ----------
alter table decisions drop constraint if exists decisions_outcome_check;
alter table decisions add constraint decisions_outcome_check
  check (outcome in ('accepted','accepted_oral','accepted_poster','waitlisted','declined'));

-- What the reviewer recommended (kept when the Chief Editor overrides it),
-- and the part of the Chief Editor's notes shared with the author, if any.
alter table decisions add column if not exists recommended_outcome text;
alter table decisions add column if not exists ce_author_note text;

create or replace function is_accepted(o text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(o in ('accepted','accepted_oral','accepted_poster'), false)
$$;

-- ---------- Reviewer ----------
create or replace function reviewer_queue()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'assignment_id', a.id, 'submission_id', a.submission_id, 'ref', s.ref, 'version', a.version,
    'due_date', a.due_date, 'assigned_at', a.created_at,
    'packet', packet(a.submission_id, a.version, (select blind_review from event_settings where id = 1)),
    'review', (select to_jsonb(r) - 'assignment_id' from reviews r where r.assignment_id = a.id),
    'decision', (select jsonb_build_object('id', d.id, 'state', d.state, 'outcome', d.outcome, 'author_message', d.author_message,
                  'recommended_outcome', d.recommended_outcome, 'ce_comment', d.ce_comment, 'ce_author_note', d.ce_author_note,
                  'decline_rationale', d.decline_rationale, 'kind', d.kind, 'revision', d.revision,
                  'approved_revision', d.approved_revision, 'sent_at', d.sent_at, 'confirm_deadline', d.confirm_deadline)
                 from decisions d where d.assignment_id = a.id and d.state <> 'invalidated' order by d.created_at desc limit 1),
    'screening', s.screening,
    'clarification', (select to_jsonb(c) from clarifications c where c.submission_id = s.id and c.cancelled_at is null order by created_at desc limit 1)
  ) order by a.due_date, a.created_at), '[]')
  from review_assignments a join submissions s on s.id = a.submission_id
  where a.reviewer_id = auth.uid() and a.state = 'active' and has_role('reviewer')
$$;

-- Save the review draft. Locked once it is with the Chief Editor or decided.
create or replace function save_review(p_assignment uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment); d decisions;
begin
  select * into d from decisions where assignment_id = a.id and state in ('draft','awaiting_ce','changes_requested','approved') for update;
  if d.state = 'awaiting_ce' then
    raise exception 'Your review is with the Chief Editor. It can be edited again only if it is sent back to you.' using errcode = 'P0001';
  elsif d.state = 'approved' then
    raise exception 'The Chief Editor has already made the final decision on this abstract.' using errcode = 'P0001';
  end if;
  if nullif(p->>'outcome', '') is not null and p->>'outcome' not in ('accepted','accepted_oral','accepted_poster','waitlisted','declined') then
    raise exception 'Choose Accept or Reject.' using errcode = 'P0001';
  end if;

  insert into reviews(assignment_id, relevance, objective, method, findings, clarity, confidential_notes, updated_at)
  values (a.id, (p->>'relevance')::int, (p->>'objective')::int, (p->>'method')::int, (p->>'findings')::int, (p->>'clarity')::int,
          left(p->>'confidential_notes', 6000), now())
  on conflict (assignment_id) do update set relevance = excluded.relevance, objective = excluded.objective, method = excluded.method,
    findings = excluded.findings, clarity = excluded.clarity, confidential_notes = excluded.confidential_notes, updated_at = now();

  if d.id is null then
    if has_sent_decision(a.submission_id) and not exists (select 1 from decisions x where x.assignment_id = a.id and x.state = 'draft') then
      return jsonb_build_object('ok', true, 'note', 'Saved. A decision was already sent for this abstract.');
    end if;
    insert into decisions(submission_id, assignment_id, version, outcome, author_message)
    values (a.submission_id, a.id, a.version, nullif(p->>'outcome', ''), left(p->>'author_message', 8000));
  else
    update decisions set outcome = nullif(p->>'outcome', ''), author_message = left(p->>'author_message', 8000), updated_at = now()
    where id = d.id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Send the review and recommendation to the Chief Editor.
create or replace function submit_recommendation(p_assignment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment); d decisions; s submissions; errs jsonb := '{}';
begin
  select * into d from decisions where assignment_id = a.id and state in ('draft','changes_requested') for update;
  select * into s from submissions where id = a.submission_id;
  if d.id is null then raise exception 'Save your review first.' using errcode = 'P0001'; end if;
  if a.version <> s.current_version then raise exception 'The abstract changed; this assignment is out of date.' using errcode = 'P0001'; end if;
  if d.outcome is null then errs := errs || '{"outcome":"Choose Accept or Reject."}'; end if;
  if coalesce(btrim(d.author_message), '') = '' then errs := errs || '{"author_message":"Write your review."}'; end if;
  if errs <> '{}' then return jsonb_build_object('ok', false, 'errors', errs); end if;

  update decisions set state = 'awaiting_ce', recommended_outcome = outcome, revision = revision + 1, updated_at = now() where id = d.id;
  update submissions set review_state = 'awaiting_ce' where id = a.submission_id;
  perform notify_role('chief_editor', 'awaiting_ce', d.id,
    format('[MATC 2027] Review ready for your decision: %s', s.ref),
    format(E'A reviewer recommended %s for abstract %s.\n\nSign in to the staff workspace (Chief Editor tab) to read the review and make the final decision.',
      case when is_accepted(d.outcome) then 'ACCEPT' else 'REJECT' end, s.ref));
  perform audit('recommendation_submitted', 'decision', d.id::text, jsonb_build_object('outcome', d.outcome));
  return jsonb_build_object('ok', true);
end $$;

-- The reviewer no longer sends decisions; the Chief Editor does.
revoke execute on function send_decision(uuid) from authenticated;

-- ---------- Releasing a decision to the author (internal) ----------
create or replace function release_decision(p_decision uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d decisions; s submissions; e event_settings; v_to text; v_label text; v_body text; v_msg text;
begin
  select * into d from decisions where id = p_decision for update;
  select * into s from submissions where id = d.submission_id;
  select * into e from event_settings where id = 1;
  if d.state = 'sent' then return; end if;
  if d.state <> 'approved' or d.approved_revision is distinct from d.revision then
    raise exception 'This decision has not been finalized by the Chief Editor.' using errcode = 'P0001'; end if;
  if d.version <> s.current_version then raise exception 'The abstract changed after the decision.' using errcode = 'P0001'; end if;
  if s.status <> 'submitted' then raise exception 'This submission is no longer active.' using errcode = 'P0001'; end if;

  v_msg := d.author_message || case when coalesce(btrim(d.ce_author_note), '') <> ''
                                    then E'\n\nNote from the Chief Editor:\n' || d.ce_author_note else '' end;
  update decisions set state = 'sent', author_message = v_msg, sent_by = auth.uid(), sent_at = now(), updated_at = now(),
    confirm_deadline = case when is_accepted(outcome) then coalesce(confirm_deadline, e.confirm_deadline) end
  where id = d.id returning * into d;
  update submissions set review_state = 'sent', updated_at = now() where id = s.id;

  v_label := case d.outcome when 'accepted' then 'Accepted' when 'accepted_oral' then 'Accepted: oral presentation'
                            when 'accepted_poster' then 'Accepted: poster presentation' when 'waitlisted' then 'Waitlisted' else 'Not accepted' end;
  select email into v_to from profiles where id = s.owner;
  v_body := format(E'A decision is available for your abstract %s.\n\nOutcome: %s\n\n%s', s.ref, v_label, d.author_message);
  if is_accepted(d.outcome) then
    v_body := v_body || format(E'\n\nPlease confirm or decline your presentation in the student portal by %s.%s%s',
      fmt_et(d.confirm_deadline - interval '1 minute'),
      case when e.registration_url is not null then E'\nRegistration: ' || e.registration_url else '' end,
      E'\nPresenter materials instructions are on the Presenter Information page.');
  end if;
  perform queue_notification('decision_released', d.id, v_to, format('[%s] Decision for %s', e.short_name, s.ref), v_body);
  perform audit('decision_sent', 'decision', d.id::text, jsonb_build_object('outcome', d.outcome, 'revision', d.revision));
end $$;
revoke all on function release_decision(uuid) from public, anon, authenticated;

create or replace function release_open() returns boolean
language sql stable security definer set search_path = public as $$
  select e.decisions_release_at is null or now() >= e.decisions_release_at from event_settings e where e.id = 1
$$;

-- ---------- Chief Editor ----------
create or replace function ce_queue()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'decision_id', d.id, 'ref', s.ref, 'state', d.state, 'outcome', d.outcome, 'recommended_outcome', coalesce(d.recommended_outcome, d.outcome),
    'author_message', d.author_message, 'decline_rationale', d.decline_rationale, 'revision', d.revision, 'kind', d.kind,
    'ce_comment', d.ce_comment, 'ce_author_note', d.ce_author_note, 'ce_at', d.ce_at, 'sent_at', d.sent_at,
    'confirm_deadline', d.confirm_deadline, 'updated_at', d.updated_at, 'own_assignment', a.reviewer_id = auth.uid(),
    'reviewer', (select coalesce(display_name, email) from profiles where id = a.reviewer_id),
    'packet', packet(s.id, d.version, false),
    'review', (select to_jsonb(r) - 'assignment_id' from reviews r where r.assignment_id = a.id),
    'screening', s.screening
  ) order by d.state <> 'awaiting_ce', d.state <> 'approved', d.updated_at desc), '[]')
  from decisions d join review_assignments a on a.id = d.assignment_id join submissions s on s.id = d.submission_id
  where has_role('chief_editor') and d.state in ('awaiting_ce','changes_requested','approved','sent')
$$;

-- Final decision. p_outcome null = accept the reviewer's recommendation as is.
-- p_share_note = true also shows the note to the author when the decision is released.
create or replace function ce_finalize(p_decision uuid, p_outcome text, p_note text, p_share_note boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions; a review_assignments; s submissions; v_out text; v_released boolean := false;
begin
  if not has_role('chief_editor') then raise exception 'Chief Editor role required' using errcode = '42501'; end if;
  select * into d from decisions where id = p_decision for update;
  if d.id is null then raise exception 'Not found' using errcode = '42501'; end if;
  select * into a from review_assignments where id = d.assignment_id;
  select * into s from submissions where id = d.submission_id;
  if d.state <> 'awaiting_ce' then raise exception 'This review is not waiting for a decision.' using errcode = 'P0001'; end if;
  if a.reviewer_id = auth.uid() then raise exception 'The Chief Editor and reviewer must be different people.' using errcode = 'P0001'; end if;
  v_out := coalesce(nullif(p_outcome, ''), d.outcome);
  if v_out not in ('accepted','accepted_oral','accepted_poster','waitlisted','declined') then raise exception 'Choose Accept or Reject.' using errcode = 'P0001'; end if;
  if is_accepted(v_out) <> is_accepted(d.outcome) and coalesce(btrim(p_note), '') = '' then
    raise exception 'Add a note explaining why you are changing the reviewer''s recommendation.' using errcode = 'P0001'; end if;
  if p_share_note and coalesce(btrim(p_note), '') = '' then raise exception 'Write the note you want the author to see.' using errcode = 'P0001'; end if;

  update decisions set outcome = v_out, recommended_outcome = coalesce(recommended_outcome, d.outcome),
    state = 'approved', approved_revision = revision,
    ce_comment = nullif(left(btrim(p_note), 4000), ''), ce_author_note = case when p_share_note then left(btrim(p_note), 4000) end,
    ce_id = auth.uid(), ce_at = now(), updated_at = now()
  where id = d.id;
  update submissions set review_state = 'approved' where id = s.id;
  perform audit('ce_finalized', 'decision', d.id::text,
    jsonb_build_object('recommended', d.outcome, 'final', v_out, 'overridden', is_accepted(v_out) <> is_accepted(d.outcome)));

  if release_open() or d.kind <> 'initial' then
    perform release_decision(d.id);
    v_released := true;
  end if;

  perform queue_notification('ce_finalized', d.id, (select email from profiles where id = a.reviewer_id),
    format('[MATC 2027] Final decision for %s', s.ref),
    format(E'The Chief Editor made the final decision on abstract %s: %s%s.%s',
      s.ref, case when is_accepted(v_out) then 'ACCEPT' else 'REJECT' end,
      case when is_accepted(v_out) <> is_accepted(d.outcome) then ' (changed from your recommendation)' else ' (your recommendation was accepted)' end,
      case when v_released then ' The author has been notified.' else ' It will be released to the author on the decision date.' end));
  return jsonb_build_object('ok', true, 'released', v_released);
end $$;

-- Release one finalized decision (after the decision date).
create or replace function ce_send_decision(p_decision uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions; e event_settings;
begin
  if not has_role('chief_editor') then raise exception 'Chief Editor role required' using errcode = '42501'; end if;
  select * into d from decisions where id = p_decision;
  select * into e from event_settings where id = 1;
  if d.id is null then raise exception 'Not found' using errcode = '42501'; end if;
  if d.state = 'sent' then return jsonb_build_object('ok', true, 'repeat', true); end if;
  if d.kind = 'initial' and not release_open() then
    raise exception 'Decisions can be sent from %.', fmt_et(e.decisions_release_at) using errcode = 'P0001'; end if;
  perform release_decision(d.id);
  return jsonb_build_object('ok', true);
end $$;

-- Release every finalized decision (after the decision date).
create or replace function ce_send_all()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; e event_settings;
begin
  if not has_role('chief_editor') then raise exception 'Chief Editor role required' using errcode = '42501'; end if;
  select * into e from event_settings where id = 1;
  if not release_open() then raise exception 'Decisions can be sent from %.', fmt_et(e.decisions_release_at) using errcode = 'P0001'; end if;
  for r in select d.id from decisions d join submissions s on s.id = d.submission_id
           where d.state = 'approved' and d.approved_revision = d.revision and s.status = 'submitted' and d.version = s.current_version loop
    perform release_decision(r.id); n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'sent', n);
end $$;

-- ---------- Author ----------
create or replace function respond_to_decision(p_decision uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions; s submissions;
begin
  select * into d from decisions where id = p_decision for update;
  select * into s from submissions where id = d.submission_id;
  if d.id is null or s.owner <> auth.uid() or d.state <> 'sent' then raise exception 'Not found' using errcode = '42501'; end if;
  if not is_accepted(d.outcome) then raise exception 'No confirmation is needed for this decision.' using errcode = 'P0001'; end if;
  if d.response is not null then raise exception 'You have already responded.' using errcode = 'P0001'; end if;
  if d.confirm_deadline is not null and now() >= d.confirm_deadline then raise exception 'The confirmation deadline has passed.' using errcode = 'P0001'; end if;
  update decisions set response = case when p_accept then 'confirmed' else 'declined' end, responded_at = now() where id = d.id;
  perform audit(case when p_accept then 'presenter_confirmed' else 'presenter_declined' end, 'submission', s.id::text);
  return jsonb_build_object('ok', true);
end $$;

-- ---------- The author's attached PDF: assigned reviewer (unless blind) and Chief Editors ----------
create or replace function can_read_attachment(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select has_role('chief_editor') or exists (
    select 1 from review_assignments a
    join submission_versions v on v.submission_id = a.submission_id and v.version = a.version
    where a.reviewer_id = auth.uid() and a.state = 'active' and has_role('reviewer')
      and v.content->>'attachment_path' = p_name
      and not coalesce((select blind_review from event_settings where id = 1), false))
$$;

drop policy if exists "reviewers read assigned" on storage.objects;
create policy "reviewers read assigned" on storage.objects for select to authenticated
  using (bucket_id = 'abstract-files' and public.can_read_attachment(name));

grant execute on function
  reviewer_queue(), save_review(uuid, jsonb), submit_recommendation(uuid),
  ce_queue(), ce_finalize(uuid, text, text, boolean), ce_send_decision(uuid), ce_send_all(),
  respond_to_decision(uuid, boolean), can_read_attachment(text), is_accepted(text), release_open()
to authenticated;

-- ---------- Status board: every staff member with a review role sees where each paper stands ----------
-- Reviewers, Chief Editors, track chairs and admins see: reference, title, track, reviewer,
-- whether the review is done, whether the Chief Editor has decided, and the paper's status.
-- No abstract text, author names or confidential notes are included.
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
      'mine', a.reviewer_id = auth.uid(),
      'due_date', a.due_date,
      'review_done', d.state in ('awaiting_ce','approved','sent'),
      'review_at', case when d.state in ('awaiting_ce','approved','sent') then d.updated_at end,
      'recommended', coalesce(d.recommended_outcome, case when d.state in ('awaiting_ce','approved','sent') then d.outcome end),
      'ce_done', d.state in ('approved','sent'),
      'ce_at', d.ce_at,
      'final', case when d.state in ('approved','sent') then d.outcome end,
      'sent_at', d.sent_at,
      'response', d.response) x
    from submissions s
    left join submission_versions v on v.submission_id = s.id and v.version = s.current_version
    left join review_assignments a on a.submission_id = s.id and a.state = 'active'
    left join lateral (select * from decisions dd where dd.submission_id = s.id and dd.state <> 'invalidated'
                       order by dd.created_at desc limit 1) d on true
    where s.status <> 'draft') t);
end $$;
grant execute on function status_board() to authenticated;
