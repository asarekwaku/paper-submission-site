-- One paper can have two or more reviewers.
-- Organizers (and Chief Editors) add reviewers one at a time on Assign papers and can
-- remove any of them. Each reviewer accepts or declines, reviews and recommends on
-- their own. The Chief Editor sees every review of the paper on each Chief Editor
-- card and makes one final decision; that closes the paper's other reviews.
-- A declined or conflicted reviewer leaves only their own seat; the paper goes back
-- to Not assigned only when nobody is left. A revised abstract goes back to all of
-- its reviewers.

-- Patch helper (fails loudly if the text has drifted).
create or replace function pg_temp.patch_fn(p_sig text, p_old text, p_new text)
returns void language plpgsql as $$
declare v_def text := pg_get_functiondef(p_sig::regprocedure);
begin
  if position(p_old in v_def) = 0 then raise exception 'patch_fn: text not found in %', p_sig; end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- 'closed': the Chief Editor decided the paper before this reviewer's review was used.
alter table review_assignments drop constraint if exists review_assignments_state_check;
alter table review_assignments add constraint review_assignments_state_check
  check (state in ('active', 'conflict', 'reassigned', 'superseded', 'withdrawn', 'declined', 'closed'));

-- Many active reviewers per paper, but each person only once.
drop index if exists one_active_assignment;
create unique index if not exists one_active_assignment_per_reviewer
  on review_assignments(submission_id, reviewer_id) where state = 'active';

-- End every active assignment of a paper (withdrawal, revision, replace-all).
-- UPDATE ... RETURNING INTO fails on more than one row, so go through a CTE.
create or replace function end_assignment(p_sub uuid, p_state text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_prev uuid;
begin
  with u as (
    update review_assignments set state = p_state, ended_at = now()
    where submission_id = p_sub and state = 'active' returning reviewer_id, created_at)
  select reviewer_id into v_prev from u order by created_at limit 1;
  update decisions set state = 'invalidated', updated_at = now()
  where submission_id = p_sub and state in ('draft','awaiting_ce','changes_requested','approved');
  return v_prev;
end $$;

-- End one reviewer's assignment and only that reviewer's open review.
create or replace function end_one_assignment(p_assignment uuid, p_state text)
returns void language plpgsql security definer set search_path = public as $$
declare v_sub uuid;
begin
  update review_assignments set state = p_state, ended_at = now()
  where id = p_assignment and state = 'active' returning submission_id into v_sub;
  if v_sub is null then return; end if;
  update decisions set state = 'invalidated', updated_at = now()
  where assignment_id = p_assignment and state in ('draft','awaiting_ce','changes_requested');
  if not exists (select 1 from review_assignments where submission_id = v_sub and state = 'active') then
    update submissions set review_state = 'queue' where id = v_sub and status = 'submitted';
  end if;
end $$;
revoke execute on function end_one_assignment(uuid, text) from public, anon, authenticated;

-- Insert one assignment and email the reviewer (shared by add-reviewer and revisions).
create or replace function add_review_assignment(p_sub uuid, p_reviewer uuid, p_by uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare s submissions; e event_settings; v_id uuid; v_due review_assignments.due_date%type;
begin
  select * into s from submissions where id = p_sub;
  select * into e from event_settings where id = 1;
  v_due := case when s.submit_window = 'late' then e.late_review_due else e.review_due end;
  insert into review_assignments(submission_id, version, reviewer_id, assigned_by, due_date)
  values (p_sub, s.current_version, p_reviewer, p_by, v_due)
  returning id into v_id;
  if s.review_state = 'queue' then update submissions set review_state = 'assigned' where id = p_sub; end if;
  perform queue_notification('review_assigned', v_id, (select email from profiles where id = p_reviewer),
    format('[%s] Abstract assigned: %s', e.short_name, s.ref),
    format(E'Paper %s "%s" has been assigned to you for review. Please submit your review by %s.\n\nSign in to the staff workspace (Reviews tab) to read it.',
      s.ref, (select title from submission_versions where submission_id = s.id and version = s.current_version), to_char(v_due, 'FMMonth FMDD, YYYY')));
  return v_id;
end $$;
revoke execute on function add_review_assignment(uuid, uuid, uuid) from public, anon, authenticated;

-- Add a reviewer to a paper, keeping the ones it already has.
create or replace function admin_add_reviewer(p_sub uuid, p_reviewer uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s submissions; v_id uuid;
begin
  select * into s from submissions where id = p_sub for update;
  if s.id is null then raise exception 'Not found' using errcode = '42501'; end if;
  if not (is_admin() or has_role('chief_editor') or exists (select 1 from user_roles where user_id = auth.uid() and role = 'track_chair' and active and track_id = s.track_id)) then
    raise exception 'Not permitted' using errcode = '42501'; end if;
  if s.status <> 'submitted' then raise exception 'Only submitted abstracts can be assigned.' using errcode = 'P0001'; end if;
  if exists (select 1 from decisions where submission_id = p_sub and state in ('approved','sent')) then
    raise exception 'The Chief Editor already decided this paper.' using errcode = 'P0001'; end if;
  if not exists (select 1 from user_roles where user_id = p_reviewer and role = 'reviewer' and active) then
    raise exception 'That person is not an active reviewer.' using errcode = 'P0001'; end if;
  if p_reviewer = s.owner or exists (select 1 from conflicts where submission_id = p_sub and reviewer_id = p_reviewer) then
    raise exception 'That reviewer has a conflict with this abstract.' using errcode = 'P0001'; end if;
  if exists (select 1 from review_assignments where submission_id = p_sub and reviewer_id = p_reviewer and state = 'active') then
    raise exception 'That reviewer already has this paper.' using errcode = 'P0001'; end if;
  v_id := add_review_assignment(p_sub, p_reviewer, auth.uid());
  perform audit('reviewer_added', 'submission', p_sub::text, jsonb_build_object('reviewer', p_reviewer));
  return jsonb_build_object('ok', true, 'assignment_id', v_id);
end $$;
grant execute on function admin_add_reviewer(uuid, uuid) to authenticated;

-- Take one reviewer off a paper. Their review in progress is closed.
create or replace function admin_remove_reviewer(p_assignment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments; s submissions;
begin
  select * into a from review_assignments where id = p_assignment;
  if a.id is null then raise exception 'Not found' using errcode = '42501'; end if;
  select * into s from submissions where id = a.submission_id for update;
  if not (is_admin() or has_role('chief_editor') or exists (select 1 from user_roles where user_id = auth.uid() and role = 'track_chair' and active and track_id = s.track_id)) then
    raise exception 'Not permitted' using errcode = '42501'; end if;
  if a.state <> 'active' then raise exception 'That reviewer is no longer on this paper.' using errcode = 'P0001'; end if;
  if exists (select 1 from decisions where assignment_id = a.id and state in ('approved','sent')) then
    raise exception 'This review is part of the final decision and can''t be removed.' using errcode = 'P0001'; end if;
  perform end_one_assignment(a.id, 'reassigned');
  perform audit('reviewer_removed', 'submission', s.id::text, jsonb_build_object('reviewer', a.reviewer_id));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function admin_remove_reviewer(uuid) to authenticated;

-- When the paper gets its final decision, close the other reviewers' open reviews
-- (their submitted reviews stay visible to the Chief Editor) and tell them.
create or replace function close_other_reviews(p_decision uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d decisions; s submissions; e event_settings;
begin
  select * into d from decisions where id = p_decision;
  select * into s from submissions where id = d.submission_id;
  select * into e from event_settings where id = 1;
  perform queue_notification('review_closed', a.id, p.email,
      format('[%s] Final decision made: %s', e.short_name, s.ref),
      format(E'The Chief Editor made the final decision on %s "%s". Your assignment on this paper is now closed. Thank you.',
        s.ref, (select title from submission_versions where submission_id = s.id and version = s.current_version)))
    from review_assignments a join profiles p on p.id = a.reviewer_id
    where a.submission_id = d.submission_id and a.state = 'active' and a.id <> d.assignment_id and p.email is not null;
  update decisions set state = 'invalidated', updated_at = now()
  where submission_id = d.submission_id and id <> d.id and state in ('draft','awaiting_ce','changes_requested');
  update review_assignments set state = 'closed', ended_at = now()
  where submission_id = d.submission_id and state = 'active' and id <> d.assignment_id;
end $$;
revoke execute on function close_other_reviews(uuid) from public, anon, authenticated;

select pg_temp.patch_fn('public.ce_finalize(uuid,text,text,boolean)',
$x$  update submissions set review_state = 'approved' where id = s.id;$x$,
$x$  update submissions set review_state = 'approved' where id = s.id;
  perform close_other_reviews(d.id);$x$);

select pg_temp.patch_fn('public.reviewer_accept_feedback(uuid)',
$x$  update submissions set review_state = 'approved' where id = s.id;$x$,
$x$  update submissions set review_state = 'approved' where id = s.id;
  perform close_other_reviews(d.id);$x$);

-- Decline: only this reviewer leaves; organizers are told how many reviewers remain.
select pg_temp.patch_fn('public.reviewer_respond(uuid,boolean,text)',
$x$  perform end_assignment(a.submission_id, 'declined');
  update submissions set review_state = 'queue' where id = a.submission_id;$x$,
$x$  perform end_one_assignment(a.id, 'declined');$x$);

-- Conflict: only this reviewer leaves; auto-route only if nobody is left.
create or replace function declare_conflict(p_assignment uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment);
begin
  insert into conflicts(submission_id, reviewer_id, note) values (a.submission_id, auth.uid(), left(p_note, 1000))
  on conflict do nothing;
  perform end_one_assignment(a.id, 'conflict');
  if not exists (select 1 from review_assignments where submission_id = a.submission_id and state = 'active') then
    perform route_submission(a.submission_id);
  end if;
  perform audit('conflict_declared', 'submission', a.submission_id::text);
  return jsonb_build_object('ok', true);
end $$;

-- Revised abstract: send it back to every reviewer it had.
select pg_temp.patch_fn('public.submit_submission(uuid)',
$x$v_window text; v_prev uuid;$x$,
$x$v_window text; v_prev uuid; v_prevs uuid[];$x$);
select pg_temp.patch_fn('public.submit_submission(uuid)',
$x$  v_prev := end_assignment(s.id, 'superseded');
  perform route_submission(s.id, v_prev);$x$,
$x$  select array_agg(reviewer_id order by created_at) into v_prevs from review_assignments where submission_id = s.id and state = 'active';
  v_prev := end_assignment(s.id, 'superseded');
  perform route_submission(s.id, v_prev);
  for i in 2 .. coalesce(array_length(v_prevs, 1), 0) loop
    if exists (select 1 from user_roles where user_id = v_prevs[i] and role = 'reviewer' and active)
       and not exists (select 1 from conflicts where submission_id = s.id and reviewer_id = v_prevs[i])
       and not exists (select 1 from review_assignments where submission_id = s.id and reviewer_id = v_prevs[i] and state = 'active') then
      perform add_review_assignment(s.id, v_prevs[i], null);
    end if;
  end loop;$x$);

-- Assign papers: one row per paper with all of its reviewers.
create or replace function assign_queue()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_admin() or has_role('chief_editor')) then raise exception 'Not permitted' using errcode = '42501'; end if;
  return jsonb_build_object(
    'papers', (select coalesce(jsonb_agg(x order by x->>'ref'), '[]') from (
      select jsonb_build_object('id', s.id, 'ref', s.ref, 'title', coalesce(v.title, s.draft->>'title'), 'track_id', s.track_id,
        'review_state', s.review_state,
        'decided', exists (select 1 from decisions d where d.submission_id = s.id and d.state in ('approved','sent')),
        'reviewers', coalesce((select jsonb_agg(jsonb_build_object(
            'assignment_id', a.id, 'reviewer_id', a.reviewer_id,
            'name', (select coalesce(display_name, email) from profiles where id = a.reviewer_id),
            'due_date', a.due_date, 'response', a.response,
            'decision_state', (select d.state from decisions d where d.assignment_id = a.id and d.state <> 'invalidated' order by d.created_at desc limit 1))
          order by a.created_at) from review_assignments a where a.submission_id = s.id and a.state = 'active'), '[]'),
        'declined', case when not exists (select 1 from review_assignments a where a.submission_id = s.id and a.state = 'active') then
          (select jsonb_build_object('by', (select coalesce(display_name, email) from profiles where id = ra.reviewer_id), 'note', ra.decline_note, 'at', ra.responded_at)
           from review_assignments ra where ra.submission_id = s.id and ra.state = 'declined' order by ra.ended_at desc nulls last limit 1) end) x
      from submissions s
      left join submission_versions v on v.submission_id = s.id and v.version = s.current_version
      where s.status = 'submitted' and not has_sent_decision(s.id)) t),
    'reviewers', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(p.display_name, p.email),
        'open', (select count(*) from review_assignments a where a.reviewer_id = p.id and a.state = 'active')) order by coalesce(p.display_name, p.email)), '[]')
      from profiles p where exists (select 1 from user_roles r where r.user_id = p.id and r.role = 'reviewer' and r.active)));
end $$;

-- Paper status: one row per paper; reviewers listed together; the paper's main
-- decision prefers a submitted review over a draft.
create or replace function status_board()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (has_role('reviewer') or has_role('chief_editor') or has_role('track_chair') or has_role('admin')) then
    raise exception 'Not permitted' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(x order by x->>'ref' nulls last), '[]') from (
    select jsonb_build_object(
      'id', s.id, 'decision_id', d.id, 'ref', s.ref, 'title', coalesce(v.title, s.draft->>'title'), 'track_id', s.track_id,
      'status', s.status, 'review_state', s.review_state, 'submitted_at', s.submitted_at,
      'reviewer', a.names, 'reviewer_count', coalesce(a.n, 0),
      'mine', coalesce(a.mine, false),
      'mine_ce', coalesce(d.ce_id = auth.uid(), false) or exists (select 1 from decision_feedback f where f.decision_id = d.id and f.ce_id = auth.uid()),
      'due_date', a.due, 'reviewer_response', a.resp,
      'declined', case when a.n is null then (select jsonb_build_object('by', (select coalesce(display_name, email) from profiles where id = ra.reviewer_id), 'note', ra.decline_note, 'at', ra.responded_at)
        from review_assignments ra where ra.submission_id = s.id and ra.state = 'declined' order by ra.ended_at desc nulls last limit 1) end,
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
      'pres', case when d.schedule_sent_at is not null then jsonb_build_object('day', d.pres_day, 'start', d.pres_start, 'end', d.pres_end,
        'room', d.pres_room, 'pres_zone', d.pres_zone, 'poster_number', d.poster_number, 'session', d.pres_session) end,
      'response', d.response) x
    from submissions s
    left join submission_versions v on v.submission_id = s.id and v.version = s.current_version
    left join lateral (
      select count(*) n, string_agg(coalesce(p.display_name, p.email), ', ' order by ra.created_at) names,
        bool_or(ra.reviewer_id = auth.uid()) mine, min(ra.due_date) due,
        case when bool_or(ra.response = 'accepted') then 'accepted' end resp
      from review_assignments ra left join profiles p on p.id = ra.reviewer_id
      where ra.submission_id = s.id and ra.state = 'active' having count(*) > 0) a on true
    left join lateral (select * from decisions dd where dd.submission_id = s.id and dd.state <> 'invalidated'
                       order by dd.state = 'draft', dd.created_at desc limit 1) d on true
    where s.status <> 'draft') t);
end $$;

-- Organizer submissions list: same idea.
create or replace function admin_submissions()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare chair_tracks int[];
begin
  if not is_admin() then
    select array_agg(track_id) into chair_tracks from user_roles where user_id = auth.uid() and role = 'track_chair' and active;
    if chair_tracks is null then raise exception 'Not permitted' using errcode = '42501'; end if;
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'ref', s.ref, 'title', coalesce(v.title, s.draft->>'title'), 'status', s.status, 'author_status', author_status(s),
    'review_state', s.review_state, 'track_id', s.track_id, 'version', s.current_version, 'submitted_at', s.submitted_at,
    'updated_at', s.updated_at, 'window', s.submit_window, 'owner_email', (select email from profiles where id = s.owner),
    'presenter', v.content->>'presenter_name', 'student_status', v.content->>'student_status',
    'reviewer_id', a.first_id, 'reviewer', a.names,
    'due_date', a.due, 'screening', s.screening,
    'review_done', exists (select 1 from decisions d join review_assignments ra on ra.id = d.assignment_id
                           where ra.submission_id = s.id and ra.state = 'active' and d.state in ('awaiting_ce','approved','sent')),
    'decision', (select jsonb_build_object('id', d.id, 'outcome', d.outcome, 'state', d.state, 'sent_at', d.sent_at, 'response', d.response, 'confirm_deadline', d.confirm_deadline, 'kind', d.kind)
                 from decisions d where d.submission_id = s.id and d.state <> 'invalidated' order by d.state = 'draft', d.created_at desc limit 1),
    'clarification', (select jsonb_build_object('due_at', c.due_at, 'responded_at', c.responded_at) from clarifications c where c.submission_id = s.id and c.cancelled_at is null order by c.created_at desc limit 1)
  ) order by s.ref nulls last), '[]')
  from submissions s
  left join submission_versions v on v.submission_id = s.id and v.version = s.current_version
  left join lateral (
    select (array_agg(ra.reviewer_id order by ra.created_at))[1] first_id,
      string_agg(coalesce(p.display_name, p.email), ', ' order by ra.created_at) names, min(ra.due_date) due
    from review_assignments ra left join profiles p on p.id = ra.reviewer_id
    where ra.submission_id = s.id and ra.state = 'active' having count(*) > 0) a on true
  where s.status <> 'draft' and (chair_tracks is null or s.track_id = any(chair_tracks)));
end $$;

-- Chief Editor: each card also carries the paper's other reviews.
select pg_temp.patch_fn('public.ce_queue()',
$x$    'screening', s.screening
  ) order by$x$,
$x$    'screening', s.screening,
    'other_reviews', (select coalesce(jsonb_agg(jsonb_build_object(
        'reviewer', (select coalesce(display_name, email) from profiles where id = oa.reviewer_id),
        'submitted', od.state in ('awaiting_ce','changes_requested','approved','sent') or (od.state = 'invalidated' and oa.state = 'closed' and od.recommended_outcome is not null),
        'outcome', case when od.state <> 'draft' then coalesce(od.recommended_outcome, od.outcome) end,
        'comments', case when od.state <> 'draft' then od.author_message end,
        'notes', case when od.state <> 'draft' then (select r.confidential_notes from reviews r where r.assignment_id = oa.id) end,
        'response', oa.response) order by oa.created_at), '[]')
      from review_assignments oa
      left join lateral (select * from decisions x where x.assignment_id = oa.id order by x.created_at desc limit 1) od on true
      where oa.submission_id = s.id and oa.id <> a.id and oa.version = d.version
        and (oa.state = 'active' or (oa.state = 'closed' and od.recommended_outcome is not null)))
  ) order by$x$);
