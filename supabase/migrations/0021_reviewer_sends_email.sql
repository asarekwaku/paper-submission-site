-- 0021: after the Chief Editor's feedback (or decision), the reviewer can edit the
-- email to the author and send it right away. The edited text replaces the
-- generated opening and reviewer feedback; confirmation and next-step details are
-- still appended for acceptances.

alter table decisions add column if not exists author_email text;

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

create or replace function reviewer_send_to_author(p_assignment uuid, p_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment); d decisions;
begin
  if coalesce(btrim(p_email), '') = '' then raise exception 'Write the email to the author.' using errcode = 'P0001'; end if;
  select * into d from decisions where assignment_id = a.id and state in ('changes_requested','approved') order by created_at desc limit 1 for update;
  if d.id is null then raise exception 'There is no final decision to send yet.' using errcode = 'P0001'; end if;
  if d.state = 'changes_requested' and d.ce_proposed_outcome is null then
    raise exception 'The Chief Editor did not set a decision. Revise your review and submit it again.' using errcode = 'P0001'; end if;
  update decisions set author_email = left(p_email, 20000) where id = d.id;
  if d.state = 'changes_requested' then perform reviewer_accept_feedback(p_assignment); end if;
  select * into d from decisions where id = d.id;
  if d.state = 'approved' then perform release_decision(d.id); end if;
  perform audit('reviewer_sent_to_author', 'decision', d.id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;
grant execute on function reviewer_send_to_author(uuid, text) to authenticated;
