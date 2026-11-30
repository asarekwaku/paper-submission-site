-- Presentation format: a recommendation to accept must say Poster or Oral presentation
-- (outcomes accepted_poster / accepted_oral). The Chief Editor can confirm or change it.
-- The acceptance email states the format and that the time and location follow
-- shortly after the author confirms. Safe to run more than once.

create or replace function submit_recommendation(p_assignment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment); d decisions; s submissions; errs jsonb := '{}';
begin
  select * into d from decisions where assignment_id = a.id and state in ('draft','changes_requested') for update;
  select * into s from submissions where id = a.submission_id;
  if d.id is null then raise exception 'Save your review first.' using errcode = 'P0001'; end if;
  if a.version <> s.current_version then raise exception 'The abstract changed; this assignment is out of date.' using errcode = 'P0001'; end if;
  if d.outcome is null then errs := errs || '{"outcome":"Choose Accept or Reject."}';
  elsif d.outcome = 'accepted' then errs := errs || '{"format":"Choose Poster or Oral presentation."}'; end if;
  if coalesce(btrim(d.author_message), '') = '' then errs := errs || '{"author_message":"Write your review."}'; end if;
  if errs <> '{}' then return jsonb_build_object('ok', false, 'errors', errs); end if;

  update decisions set state = 'awaiting_ce', recommended_outcome = outcome, revision = revision + 1, updated_at = now() where id = d.id;
  update submissions set review_state = 'awaiting_ce' where id = a.submission_id;
  perform notify_role('chief_editor', 'awaiting_ce', d.id,
    format('[MATC 2027] Review ready for your decision: %s', s.ref),
    format(E'A reviewer recommended %s for abstract %s.\n\nSign in to the staff workspace (Chief Editor tab) to read the review and make the final decision.',
      case d.outcome when 'accepted_poster' then 'ACCEPT (poster)' when 'accepted_oral' then 'ACCEPT (oral presentation)' else 'REJECT' end, s.ref));
  perform audit('recommendation_submitted', 'decision', d.id::text, jsonb_build_object('outcome', d.outcome));
  return jsonb_build_object('ok', true);
end $$;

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
    v_body := v_body || case d.outcome
      when 'accepted_poster' then E'\n\nPresentation format: Poster. The time and poster location will be communicated to you shortly after you confirm your acceptance to present.'
      when 'accepted_oral' then E'\n\nPresentation format: Oral presentation. The time and presentation location will be communicated to you shortly after you confirm your acceptance to present.'
      else E'\n\nThe time and poster/presentation location will be communicated to you shortly after you confirm your acceptance to present.' end;
    v_body := v_body || format(E'\n\nPlease confirm or decline your presentation in the student portal by %s.%s%s',
      fmt_et(d.confirm_deadline - interval '1 minute'),
      case when e.registration_url is not null then E'\nRegistration: ' || e.registration_url else '' end,
      E'\nPresenter materials instructions are on the Presenter Information page.');
  end if;
  perform queue_notification('decision_released', d.id, v_to, format('[%s] Decision for %s', e.short_name, s.ref), v_body);
  perform audit('decision_sent', 'decision', d.id::text, jsonb_build_object('outcome', d.outcome, 'revision', d.revision));
end $$;
revoke all on function release_decision(uuid) from public, anon, authenticated;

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
  if v_out = 'accepted' then raise exception 'Choose Poster or Oral presentation.' using errcode = 'P0001'; end if;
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
      s.ref, case v_out when 'accepted_poster' then 'ACCEPT (poster)' when 'accepted_oral' then 'ACCEPT (oral presentation)' else 'REJECT' end,
      case when is_accepted(v_out) <> is_accepted(d.outcome) then ' (changed from your recommendation)' else ' (your recommendation was accepted)' end,
      case when v_released then ' The author has been notified.' else ' It will be released to the author on the decision date.' end));
  return jsonb_build_object('ok', true, 'released', v_released);
end $$;
