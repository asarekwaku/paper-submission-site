-- Reviewers accept or decline each paper assigned to them.
-- Accept: the assignment is marked accepted and the reviewer can start.
-- Decline: the assignment ends ('declined'), the paper goes back to
-- Not assigned, and organizers get the editable "Reviewer declined" email.
-- Assign papers and Paper status show the reviewer's answer.

alter table review_assignments add column if not exists response text check (response in ('accepted', 'declined'));
alter table review_assignments add column if not exists responded_at timestamptz;
alter table review_assignments add column if not exists decline_note text;

alter table review_assignments drop constraint if exists review_assignments_state_check;
alter table review_assignments add constraint review_assignments_state_check
  check (state in ('active', 'conflict', 'reassigned', 'superseded', 'withdrawn', 'declined'));

-- Reviews already under way count as accepted.
update review_assignments a set response = 'accepted', responded_at = coalesce(responded_at, now())
where a.state = 'active' and a.response is null
  and (exists (select 1 from decisions d where d.assignment_id = a.id)
       or exists (select 1 from reviews r where r.assignment_id = a.id));

create or replace function reviewer_respond(p_assignment uuid, p_accept boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment); s submissions; e event_settings; v_title text;
begin
  if a.state <> 'active' then raise exception 'This paper is no longer assigned to you.' using errcode = 'P0001'; end if;
  if p_accept then
    update review_assignments set response = 'accepted', responded_at = now() where id = a.id;
    perform audit('reviewer_accepted_assignment', 'submission', a.submission_id::text);
    return jsonb_build_object('ok', true);
  end if;
  if a.response = 'accepted' and exists (select 1 from decisions d where d.assignment_id = a.id and d.state <> 'draft' and d.state <> 'invalidated') then
    raise exception 'You already submitted a review for this paper.' using errcode = 'P0001'; end if;

  update review_assignments set response = 'declined', responded_at = now(), decline_note = nullif(left(btrim(coalesce(p_note, '')), 1000), '')
  where id = a.id;
  perform end_assignment(a.submission_id, 'declined');
  update submissions set review_state = 'queue' where id = a.submission_id;

  select * into s from submissions where id = a.submission_id;
  select * into e from event_settings where id = 1;
  select title into v_title from submission_versions where submission_id = s.id and version = s.current_version;
  perform queue_notification('reviewer_declined', a.id, x.email,
    format('[%s] Reviewer declined: %s', e.short_name, s.ref),
    format(E'%s declined to review %s "%s", so it needs a new reviewer.%s\n\nSign in to the staff workspace and open the Assign papers tab to choose a reviewer.',
      coalesce((select nullif(btrim(display_name), '') from profiles where id = a.reviewer_id), 'The reviewer'), s.ref, v_title,
      coalesce(E'\n\nReason: ' || nullif(left(btrim(coalesce(p_note, '')), 1000), ''), '')))
  from (select distinct p.email from user_roles r join profiles p on p.id = r.user_id
        where r.active and r.role = 'admin' and p.email is not null) x;
  perform audit('reviewer_declined_assignment', 'submission', a.submission_id::text, jsonb_build_object('note', p_note));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function reviewer_respond(uuid, boolean, text) to authenticated;

-- Patch helper (fails loudly if the text has drifted).
create or replace function pg_temp.patch_fn(p_sig text, p_old text, p_new text)
returns void language plpgsql as $$
declare v_def text := pg_get_functiondef(p_sig::regprocedure);
begin
  if position(p_old in v_def) = 0 then raise exception 'patch_fn: text not found in %', p_sig; end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- Reviewer list: include the reviewer's answer.
select pg_temp.patch_fn('public.reviewer_queue()',
$x$'due_date', a.due_date, 'assigned_at', a.created_at,$x$,
$x$'due_date', a.due_date, 'assigned_at', a.created_at, 'response', a.response,$x$);

-- Assign papers: reviewer's answer, and who last declined an unassigned paper.
select pg_temp.patch_fn('public.assign_queue()',
$x$'due_date', a.due_date) x$x$,
$x$'due_date', a.due_date, 'response', a.response,
        'decision_state', (select d.state from decisions d where d.assignment_id = a.id and d.state <> 'invalidated' order by d.created_at desc limit 1),
        'declined', case when a.id is null then (select jsonb_build_object('by', (select coalesce(display_name, email) from profiles where id = ra.reviewer_id), 'note', ra.decline_note, 'at', ra.responded_at)
          from review_assignments ra where ra.submission_id = s.id and ra.state = 'declined' order by ra.ended_at desc nulls last limit 1) end) x$x$);

-- Paper status: same two fields.
select pg_temp.patch_fn('public.status_board()',
$x$'due_date', a.due_date,$x$,
$x$'due_date', a.due_date, 'reviewer_response', a.response,
      'declined', case when a.id is null then (select jsonb_build_object('by', (select coalesce(display_name, email) from profiles where id = ra.reviewer_id), 'note', ra.decline_note, 'at', ra.responded_at)
        from review_assignments ra where ra.submission_id = s.id and ra.state = 'declined' order by ra.ended_at desc nulls last limit 1) end,$x$);

-- Email fill-ins {reviewer} and {reason} for the declined email.
select pg_temp.patch_fn('public.queue_notification(text,uuid,text,text,text)',
$x$'question', coalesce(c.message, ''), 'answer', coalesce(c.response, ''));$x$,
$x$'question', coalesce(c.message, ''), 'answer', coalesce(c.response, ''))
      || coalesce((select jsonb_build_object(
           'reviewer', coalesce((select nullif(btrim(display_name), '') from profiles where id = ra.reviewer_id), 'The reviewer'),
           'reason', case when coalesce(btrim(ra.decline_note), '') <> '' then 'Reason: ' || ra.decline_note else '' end)
         from review_assignments ra where ra.id = p_entity), '{}'::jsonb);$x$);

insert into email_templates(kind, label, sent_to, sort, subject, body, default_subject, default_body, vars)
values ('reviewer_declined', 'Reviewer declined a paper', 'Organizers', 33,
  '[{short_name}] Reviewer declined: {ref}',
  E'{reviewer} declined to review {ref} "{title}", so it needs a new reviewer.\n\n{reason}\n\nSign in to the staff workspace and open the Assign papers tab to choose a reviewer.',
  '[{short_name}] Reviewer declined: {ref}',
  E'{reviewer} declined to review {ref} "{title}", so it needs a new reviewer.\n\n{reason}\n\nSign in to the staff workspace and open the Assign papers tab to choose a reviewer.',
  'reviewer reason title ref short_name track')
on conflict (kind) do nothing;

-- The assignment email now asks the reviewer to accept or decline (only if not edited).
update email_templates
set body = E'Paper {ref} "{title}" has been assigned to you for review.\n\nSign in to the staff workspace (Reviews tab) to accept or decline it. If you accept, please submit your review by {review_due}.',
    default_body = E'Paper {ref} "{title}" has been assigned to you for review.\n\nSign in to the staff workspace (Reviews tab) to accept or decline it. If you accept, please submit your review by {review_due}.'
where kind = 'review_assigned' and body = default_body;
