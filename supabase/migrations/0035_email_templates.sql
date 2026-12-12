-- Organizers edit the automatic emails (Website content > Emails).
-- Every email still goes through queue_notification(); when a template exists
-- for its kind, the template's subject and body replace the built-in text.
-- Placeholders such as {name}, {ref} and {title} are filled per email.
-- {built_in} / {built_in_subject} insert the automatic text, which is how
-- emails built from each paper (decisions, feedback) keep their details.
-- Seeds reproduce today's wording, so nothing changes until an organizer edits.
-- Also: milestones.on_home picks the dates shown on the home page.

create table if not exists email_templates (
  kind text primary key,
  label text not null,
  sent_to text not null,
  sort int not null default 0,
  subject text not null,
  body text not null,
  default_subject text not null,
  default_body text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table email_templates enable row level security;
drop policy if exists email_templates_staff on email_templates;
create policy email_templates_staff on email_templates for all
  using (can_edit_content()) with check (can_edit_content());
-- Only subject and body are editable from the browser.
revoke all on email_templates from anon, authenticated;
grant select on email_templates to authenticated;
grant update (subject, body, updated_at, updated_by) on email_templates to authenticated;

insert into email_templates(kind, label, sent_to, sort, subject, body, default_subject, default_body)
select k, l, t, s, sub, b, sub, b from (values
  ('submission_received', 'Submission confirmation', 'Author', 1,
   '{short_name} abstract confirmation (ID {ref})',
   E'Dear {name},\n\nThank you for submitting your abstract, “{title}”, to the {conference} ({dates}, College Park). Your submission ID is {ref}.\n\nYou can follow the status of your submission on the Author Portal. Decisions will be released on or after {decision_date}.\n\nOnce again, thank you and very best in the remainder of the process.\n\nBest regards,\n{short_name} Organizing Committee'),
  ('submission_revised', 'Revised abstract received', 'Author', 2,
   '[{short_name}] Revised abstract received: {ref}',
   E'We received version {version} of your abstract "{title}".\n\nSubmission ID: {ref}\nReceived: {now}\n\nYou can follow its status in the Author Portal.'),
  ('clarification_requested', 'Clarification request', 'Author', 3,
   '[{short_name}] Clarification requested for {ref}',
   'The review committee has a question about your abstract {ref}. Please sign in to the author portal to read it and respond by {due}.'),
  ('decision_released', 'Decision', 'Author', 4, '{built_in_subject}', '{built_in}'),
  ('format_released', 'Presentation format', 'Author', 5, '{built_in_subject}', '{built_in}'),
  ('schedule_released', 'Presentation details', 'Author', 6, '{built_in_subject}', '{built_in}'),
  ('review_assigned', 'Review assigned', 'Reviewer', 10,
   '{built_in_subject}',
   E'Paper {ref} "{title}" has been assigned to you for review. Please submit your review by {review_due}.\n\nSign in to the staff workspace (Reviews tab) to read it.'),
  ('withdrawn', 'Paper withdrawn', 'Reviewer', 11,
   '[{short_name}] Paper withdrawn: {ref}',
   'The author withdrew {ref} "{title}". You no longer need to review it.'),
  ('ce_feedback', 'Chief Editor feedback', 'Reviewer', 12, '{built_in_subject}', '{built_in}'),
  ('ce_finalized', 'Final decision', 'Reviewer', 13, '{built_in_subject}', '{built_in}'),
  ('decision_followup', 'New decision opened', 'Reviewer', 14, '{built_in_subject}', '{built_in}'),
  ('new_submission', 'New submission', 'Chief Editors', 20,
   '[{short_name}] New submission: {ref}',
   E'A new paper was submitted.\n\nID: {ref}\nTitle: {title}\nTrack: {track}\n\nThis is for your information. The organizers will assign a reviewer, and you will be notified when the review is ready for your decision.'),
  ('awaiting_ce', 'Review ready for decision', 'Chief Editors', 21, '{built_in_subject}', '{built_in}'),
  ('reviewer_accepted', 'Reviewer accepted decision', 'Chief Editor', 22, '{built_in_subject}', '{built_in}'),
  ('unassigned_alert', 'Paper to assign', 'Organizers', 30, '{built_in_subject}', '{built_in}'),
  ('clarification_answered', 'Clarification answered', 'Organizers', 31, '{built_in_subject}', '{built_in}')
) v(k, l, t, s, sub, b)
on conflict (kind) do nothing;

-- Fill {placeholders} in one pass: braces inside values are not expanded.
create or replace function render_email(p_text text, p_vars jsonb)
returns text language plpgsql immutable as $$
declare k text; v text; res text := p_text;
begin
  for k, v in select key, value from jsonb_each_text(p_vars) loop
    res := replace(res, '{' || k || '}', replace(coalesce(v, ''), '{', chr(57344)));
  end loop;
  return replace(res, chr(57344), '{');
end $$;

create or replace function queue_notification(p_kind text, p_entity uuid, p_to text, p_subject text, p_body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_sub uuid; v_corr text; t email_templates; e event_settings; s submissions;
        v_content jsonb; v_name text; v_due text; v_author boolean; v_subject text; v_body text; v_vars jsonb;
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
    select * into t from email_templates where kind =
      case when p_kind = 'submission_received' and p_subject ~* 'revised abstract' then 'submission_revised' else p_kind end;
    if t.kind is not null and btrim(t.subject) <> '' and btrim(t.body) <> '' then
      select * into e from event_settings where id = 1;
      select * into s from submissions where id = coalesce(
        (select id from submissions where id = p_entity),
        (select submission_id from review_assignments where id = p_entity),
        (select submission_id from decisions where id = p_entity),
        (select submission_id from clarifications where id = p_entity));
      if s.id is not null then
        select content into v_content from submission_versions where submission_id = s.id and version = s.current_version;
        v_content := coalesce(v_content, s.draft, '{}'::jsonb);
        select fmt_et(due_at) into v_due from clarifications
          where submission_id = s.id and cancelled_at is null order by created_at desc limit 1;
      end if;
      v_author := t.sent_to = 'Author';
      v_name := case when v_author then coalesce(nullif(btrim(v_content->>'presenter_name'), ''),
                       (select nullif(btrim(display_name), '') from profiles where id = s.owner), 'author')
                     else coalesce((select nullif(btrim(display_name), '') from profiles where lower(email) = lower(p_to) limit 1), 'colleague') end;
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
        'built_in_subject', p_subject, 'built_in', p_body);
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

-- Home page dates: chosen with a checkbox instead of by label.
alter table milestones add column if not exists on_home boolean not null default false;
update milestones set on_home = true
where label ~ '^(Abstract deadline|Decisions released|Presenter confirmation|Conference$)';
