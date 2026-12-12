-- Every automatic email gets full, editable text (Website content > Emails).
-- Emails that used to come through as {built_in} are split by case and get
-- their own templates: Accept / Reject / Waitlist decisions, poster / oral
-- format and schedule notices, the three "paper to assign" alerts, etc.
-- The per-paper details (feedback, dates, room, notes) become placeholders.
-- A decision whose email was written by hand for that paper (author_email)
-- is still sent as written. Sign-in code emails are Supabase Auth templates
-- and are edited in the Supabase dashboard, not here.

alter table email_templates add column if not exists vars text not null default '';

-- Retire the {built_in} rows that are now split, unless someone edited them.
delete from email_templates
where kind in ('decision_released', 'format_released', 'schedule_released', 'unassigned_alert')
  and subject = default_subject and body = default_body;

insert into email_templates(kind, label, sent_to, sort, subject, body, default_subject, default_body)
select k, l, t, s, sub, b, sub, b from (values
  ('decision_accepted', 'Decision: accepted', 'Author', 4,
   '[{short_name}] Decision for {ref}: Accepted',
   E'Dear {name},\n\nCongratulations! Your abstract {ref}, "{title}", has been accepted for {decision} at the {conference} ({short_name}).\n\n{feedback}\n\nPlease confirm or decline your presentation in the Author Portal by {confirm_by}.\n\n{next_steps}\n\n{registration}\n\nPresenter materials instructions are on the Presenter Information page.\n\nBest regards,\n{short_name} Organizing Committee'),
  ('decision_rejected', 'Decision: not accepted', 'Author', 5,
   '[{short_name}] Decision for {ref}: Not accepted',
   E'Dear {name},\n\nThank you for submitting your abstract {ref}, "{title}", to the {conference} ({short_name}). After careful review, we regret that it has not been accepted for presentation.\n\n{feedback}\n\nBest regards,\n{short_name} Organizing Committee'),
  ('decision_waitlisted', 'Decision: waitlisted', 'Author', 6,
   '[{short_name}] Decision for {ref}: Waitlisted',
   E'Dear {name},\n\nYour abstract {ref}, "{title}", has been placed on the waitlist for the {conference} ({short_name}). We will contact you if a presentation slot opens.\n\n{feedback}\n\nBest regards,\n{short_name} Organizing Committee'),
  ('format_oral', 'Format: oral presentation', 'Author', 7,
   '[{short_name}] Presentation format for {ref}: Oral Presentation',
   E'Congratulations! Your abstract {ref}, "{title}", has been accepted for Oral Presentation at the {conference} ({short_name}).\n\nYou will give an oral presentation. Please submit your presentation slides in PowerPoint format (.pptx) no later than {slides_due}, one month before the conference. Slide and timing guidance are on the Presenter Information page.\n\n{confirm_reminder}\n\nThe date, time and room of your presentation will follow in a separate notice.'),
  ('format_poster', 'Format: poster', 'Author', 8,
   '[{short_name}] Presentation format for {ref}: Poster Presentation',
   E'Congratulations! Your abstract {ref}, "{title}", has been accepted for Poster Presentation at the {conference} ({short_name}).\n\nYou will present a poster. Please print your poster and bring it with you on the day of your presentation ({dates}). Poster size and printing guidance are on the Presenter Information page.\n\n{confirm_reminder}\n\nThe date, time and room of your presentation will follow in a separate notice.'),
  ('schedule_oral', 'Presentation details: oral', 'Author', 9,
   '[{short_name}] Your presentation details: {ref} (Oral Presentation)',
   E'Dear {name},\n\nWe are pleased to confirm that your abstract {ref}, "{title}", will be presented as an Oral Presentation at the {conference} ({short_name}). Here are your presentation details.\n\nDate: {pres_date}\nTime: {pres_time}\nVenue: {room}, {venue}\nSession: {session}\n\nPlease submit your presentation slides in PowerPoint format (.pptx) no later than {slides_due}, and arrive at least 15 minutes before your session.\n\n{confirm_reminder}\n\nPresenter guidance is on the Presenter Information page. We look forward to seeing you at the conference.\n\nBest regards,\n{short_name} Organizing Committee'),
  ('schedule_poster', 'Presentation details: poster', 'Author', 10,
   '[{short_name}] Your presentation details: {ref} (Poster Presentation)',
   E'Dear {name},\n\nWe are pleased to confirm that your abstract {ref}, "{title}", will be presented as a Poster Presentation at the {conference} ({short_name}). Here are your presentation details.\n\nDate: {pres_date}\nTime: {pres_time}\nVenue: {room}, {venue}\nZone: {zone}\nPoster number: {poster_number}\n\nPlease print your poster and bring it with you on the day. Set it up at your zone and poster number before the session begins.\n\n{confirm_reminder}\n\nPresenter guidance is on the Presenter Information page. We look forward to seeing you at the conference.\n\nBest regards,\n{short_name} Organizing Committee'),
  ('awaiting_ce_revised', 'Revised review ready for decision', 'Chief Editors', 22,
   '[{short_name}] Revised review ready for your decision: {ref}',
   E'A reviewer revised the review and now recommends {recommendation} for abstract {ref}.\n\nSign in to the staff workspace (Chief Editor tab) to read the review and make the final decision.'),
  ('unassigned_new', 'New paper to assign', 'Organizers', 30,
   '[{short_name}] New paper to assign: {ref}',
   E'A new paper, {ref} "{title}", was submitted and needs a reviewer.\n\nSign in to the staff workspace and open the Assign papers tab to choose a reviewer.'),
  ('unassigned_revised', 'Revised paper to assign', 'Organizers', 31,
   '[{short_name}] Revised paper to assign: {ref}',
   E'The author submitted a revised version of {ref} "{title}", and its previous reviewer is no longer available, so it needs a reviewer.\n\nSign in to the staff workspace and open the Assign papers tab to choose a reviewer.'),
  ('unassigned_conflict', 'Paper to reassign (conflict)', 'Organizers', 32,
   '[{short_name}] Paper to reassign: {ref}',
   E'The reviewer of {ref} "{title}" declared a conflict of interest, so it needs a new reviewer.\n\nSign in to the staff workspace and open the Assign papers tab to choose a reviewer.')
) v(k, l, t, s, sub, b)
on conflict (kind) do nothing;

-- Full text for the rows that were {built_in}; edited rows are left alone.
update email_templates x set subject = v.sub, body = coalesce(v.b, x.body), default_subject = v.sub, default_body = coalesce(v.b, x.body)
from (values
  ('review_assigned', '[{short_name}] New abstract assigned: {ref}', null),
  ('ce_feedback', '[{short_name}] Chief Editor feedback on your review: {ref}',
   E'The Chief Editor has reviewed your review of abstract {ref}.\n\nChief Editor''s decision: {ce_decision}\n\nFeedback:\n{ce_note}\n\nSign in to the staff workspace (Reviews tab). Click "Accept the Chief Editor''s decision" to make it final, or revise your review and submit it again.'),
  ('ce_finalized', '[{short_name}] Final decision for {ref}',
   E'The Chief Editor made the final decision on abstract {ref}: {final_decision} {recommendation_note}. The organizers will send it to the author.'),
  ('decision_followup', '[{short_name}] New decision for {ref}',
   'An administrator opened a new decision for an abstract you reviewed. Sign in to prepare it for Chief Editor approval.'),
  ('awaiting_ce', '[{short_name}] Review ready for your decision: {ref}',
   E'A reviewer recommended {recommendation} for abstract {ref}.\n\nSign in to the staff workspace (Chief Editor tab) to read the review and make the final decision.'),
  ('reviewer_accepted', '[{short_name}] Reviewer accepted your decision: {ref}',
   E'The reviewer accepted your decision on abstract {ref}. It is now final.\n\n{decision_message}\n\nThe organizers will send it to the author.'),
  ('clarification_answered', '[{short_name}] Author answered your clarification: {ref}',
   E'The author of {ref} answered your clarification request.\n\nYour question:\n{question}\n\nAuthor''s answer:\n{answer}\n\nSign in to the staff workspace (Paper status tab) to see the paper.')
) v(k, sub, b)
where x.kind = v.k and x.subject = x.default_subject and x.body = x.default_body
  and (x.subject like '%{built_in%' or x.body like '%{built_in%');
-- (review_assigned keeps its body; only its subject was {built_in_subject}.)
update email_templates set sort = 35 where kind = 'clarification_answered';

-- Which fill-in words each email can use (shown in the editor).
update email_templates set vars = case
  when kind in ('decision_accepted') then 'name title ref conference short_name decision feedback confirm_by next_steps registration'
  when kind in ('decision_rejected', 'decision_waitlisted') then 'name title ref conference short_name feedback'
  when kind in ('format_oral', 'format_poster') then 'name title ref conference short_name dates slides_due confirm_reminder'
  when kind in ('schedule_oral', 'schedule_poster') then 'name title ref conference short_name pres_date pres_time room venue session zone poster_number slides_due confirm_reminder'
  when kind in ('submission_received') then 'name title ref conference short_name dates decision_date'
  when kind in ('submission_revised') then 'name title ref short_name version now'
  when kind in ('clarification_requested') then 'name title ref short_name due'
  when kind in ('clarification_answered') then 'ref title short_name question answer'
  when kind in ('review_assigned') then 'name title ref short_name track review_due'
  when kind in ('withdrawn', 'decision_followup') then 'name title ref short_name'
  when kind in ('ce_feedback') then 'name title ref short_name ce_decision ce_note'
  when kind in ('ce_finalized') then 'name title ref short_name final_decision recommendation_note'
  when kind in ('awaiting_ce', 'awaiting_ce_revised') then 'name title ref short_name recommendation'
  when kind in ('reviewer_accepted') then 'name title ref short_name decision_message'
  when kind in ('new_submission') then 'name title ref short_name track'
  when kind like 'unassigned_%' then 'title ref short_name track'
  else 'name title ref conference short_name' end;

-- Render: also tidy blank lines left by empty fill-ins.
create or replace function render_email(p_text text, p_vars jsonb)
returns text language plpgsql immutable as $$
declare k text; v text; res text := p_text;
begin
  for k, v in select key, value from jsonb_each_text(p_vars) loop
    res := replace(res, '{' || k || '}', replace(coalesce(v, ''), '{', chr(57344)));
  end loop;
  res := regexp_replace(res, E'[ \\t]+\\n', E'\n', 'g');
  res := regexp_replace(res, E'\\n{3,}', E'\n\n', 'g');
  return btrim(replace(res, chr(57344), '{'), E' \n');
end $$;

create or replace function queue_notification(p_kind text, p_entity uuid, p_to text, p_subject text, p_body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_sub uuid; v_corr text; t email_templates; e event_settings; s submissions; d decisions; c clarifications;
        v_key text; v_content jsonb; v_name text; v_due text; v_subject text; v_body text; v_vars jsonb;
        v_staged boolean; v_caps text;
begin
  if p_kind in ('submission_received','clarification_requested') then
    v_sub := p_entity;
  elsif p_kind in ('decision_released','format_released','schedule_released') then
    select submission_id into v_sub from decisions where id = p_entity;
  end if;
  if v_sub is not null then
    v_corr := corresponding_email(v_sub);
    if v_corr ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then p_to := v_corr; end if;
  end if;
  if p_to is null then return null; end if;
  p_subject := replace(p_subject, '[MATC 2027]', '[MASTC 2027]');
  p_body := replace(p_body, 'Mid-Atlantic Transportation Conference', 'Mid-Atlantic Student Transportation Conference');
  p_body := replace(replace(p_body, 'student portal', 'author portal'), 'Student Portal', 'Author Portal');

  -- Organizer-edited template, if any. Any problem falls back to the built-in text.
  begin
    select * into d from decisions where id = p_entity;
    select * into c from clarifications where id = p_entity;
    v_key := case
      when p_kind = 'submission_received' and p_subject ~* 'revised abstract' then 'submission_revised'
      when p_kind = 'decision_released' then
        case when is_accepted(d.outcome) then 'decision_accepted' when d.outcome = 'waitlisted' then 'decision_waitlisted' else 'decision_rejected' end
      when p_kind = 'format_released' then case when d.outcome = 'accepted_oral' then 'format_oral' else 'format_poster' end
      when p_kind = 'schedule_released' then case when d.outcome = 'accepted_oral' then 'schedule_oral' else 'schedule_poster' end
      when p_kind = 'awaiting_ce' and p_subject ~* 'revised review' then 'awaiting_ce_revised'
      when p_kind = 'unassigned_alert' then
        case when p_subject ~* 'reassign' then 'unassigned_conflict' when p_subject ~* 'revised paper' then 'unassigned_revised' else 'unassigned_new' end
      else p_kind end;
    select * into t from email_templates where kind = v_key;
    -- A decision email written by hand for this paper is sent as written.
    if p_kind = 'decision_released' and coalesce(btrim(d.author_email), '') <> '' then t := null; end if;

    if t.kind is not null and btrim(t.subject) <> '' and btrim(t.body) <> '' then
      select * into e from event_settings where id = 1;
      select * into s from submissions where id = coalesce(
        (select id from submissions where id = p_entity), d.submission_id, c.submission_id,
        (select submission_id from review_assignments where id = p_entity));
      if s.id is not null then
        select content into v_content from submission_versions where submission_id = s.id and version = s.current_version;
        v_content := coalesce(v_content, s.draft, '{}'::jsonb);
        select fmt_et(due_at) into v_due from clarifications
          where submission_id = s.id and cancelled_at is null order by created_at desc limit 1;
      end if;
      v_name := case when t.sent_to = 'Author' then coalesce(nullif(btrim(v_content->>'presenter_name'), ''),
                       (select nullif(btrim(display_name), '') from profiles where id = s.owner), 'author')
                     else coalesce((select nullif(btrim(display_name), '') from profiles where lower(email) = lower(p_to) limit 1), 'colleague') end;
      v_staged := e.staged_notices and format_label(d.outcome) is not null;
      v_caps := case d.outcome when 'accepted_poster' then 'ACCEPT (poster)' when 'accepted_oral' then 'ACCEPT (oral presentation)'
                  when 'waitlisted' then 'WAITLIST' when 'declined' then 'REJECT' end;
      v_vars := jsonb_build_object(
        'name', v_name, 'ref', s.ref, 'title', v_content->>'title',
        'track', coalesce((select name from tracks where id = s.track_id), '—'),
        'conference', e.name, 'short_name', e.short_name,
        'dates', case when to_char(e.day1, 'MM') = to_char(e.day2, 'MM')
                      then to_char(e.day1, 'FMMonth FMDD') || '–' || to_char(e.day2, 'FMDD, YYYY')
                      else to_char(e.day1, 'FMMonth FMDD') || ' – ' || to_char(e.day2, 'FMMonth FMDD, YYYY') end,
        'decision_date', coalesce(to_char(e.decisions_release_at at time zone 'America/New_York', 'FMMonth FMDD, YYYY'), 'the decision date'),
        'review_due', to_char(coalesce((select due_date from review_assignments where id = p_entity),
                        case when s.submit_window = 'late' then e.late_review_due else e.review_due end), 'FMMonth FMDD, YYYY'),
        'due', coalesce(v_due, 'the date shown in the portal'),
        'version', s.current_version, 'now', fmt_et(now()), 'site', 'https://matc2027.com',
        'built_in_subject', p_subject, 'built_in', p_body)
      || jsonb_build_object(
        -- decisions and notices
        'decision', case when v_staged or format_label(d.outcome) is null then 'presentation' else format_label(d.outcome) end,
        'feedback', case when coalesce(btrim(d.author_message), '') <> '' then E'Reviewer feedback:\n' || d.author_message else '' end,
        'confirm_by', coalesce(fmt_et(coalesce(d.confirm_deadline, e.confirm_deadline) - interval '1 minute'), 'the confirmation date'),
        'next_steps', case when v_staged
          then 'Further details on whether you will give a poster presentation or an oral presentation will be communicated to you shortly, followed by the date, time and room of your presentation.'
          else 'The date, time and room of your presentation will be sent in a separate notice.' end,
        'registration', case when e.registration_url is not null then 'Registration: ' || e.registration_url else '' end,
        'confirm_reminder', case when d.id is not null and d.response is null
          then 'If you have not yet confirmed, please confirm or decline in the author portal by '
               || fmt_et(coalesce(d.confirm_deadline, e.confirm_deadline) - interval '1 minute') || '.' else '' end,
        'slides_due', to_char(e.day1 - interval '1 month', 'FMMonth FMDD, YYYY'),
        'pres_date', coalesce(to_char(d.pres_day, 'FMDay, FMMonth FMDD, YYYY'), 'to be announced'),
        'pres_time', coalesce(to_char(d.pres_day + d.pres_start, 'FMHH12:MI AM') || coalesce(' to ' || to_char(d.pres_day + d.pres_end, 'FMHH12:MI AM'), '') || ' ET', 'to be announced'),
        'room', coalesce(nullif(btrim(d.pres_room), ''), 'room to be announced'),
        'venue', concat_ws(', ', e.venue, e.venue_detail),
        'session', coalesce(nullif(btrim(d.pres_session), ''), 'to be announced'),
        'zone', coalesce(nullif(btrim(d.pres_zone), ''), 'to be announced'),
        'poster_number', coalesce(d.poster_number::text, 'to be announced'),
        -- staff notices
        'recommendation', v_caps,
        'final_decision', v_caps,
        'recommendation_note', case when d.recommended_outcome is not null and is_accepted(d.outcome) <> is_accepted(d.recommended_outcome)
          then '(changed from your recommendation)' else '(your recommendation was accepted)' end,
        'ce_decision', case d.ce_proposed_outcome when 'accepted_poster' then 'Accept for Poster Presentation'
          when 'accepted_oral' then 'Accept for Oral Presentation' when 'declined' then 'Reject' end,
        'ce_note', coalesce(d.ce_comment, ''),
        'decision_message', coalesce(d.decision_message, ''),
        'question', coalesce(c.message, ''), 'answer', coalesce(c.response, ''));
      v_subject := render_email(t.subject, v_vars);
      v_body := render_email(t.body, v_vars);
      if btrim(coalesce(v_subject, '')) <> '' and btrim(coalesce(v_body, '')) <> '' then
        p_subject := v_subject; p_body := v_body;
      end if;
    end if;
  exception when others then null;
  end;

  insert into notifications(kind, entity_id, recipient, subject, body)
  values (p_kind, p_entity, p_to, p_subject, p_body)
  on conflict do nothing
  returning id into v_id;
  return v_id;
end $$;
