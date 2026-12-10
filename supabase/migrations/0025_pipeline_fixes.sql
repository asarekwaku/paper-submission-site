-- Fixes found in the end-to-end test (2026-12-10).

-- 1. "Accept, send on the decision date" keeps the reviewer's edited email,
--    so the author gets that email on the decision date instead of the default template.
create or replace function reviewer_accept_feedback(p_assignment uuid, p_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment);
begin
  if nullif(btrim(p_email), '') is not null then
    update decisions set author_email = left(p_email, 20000)
    where assignment_id = a.id and state = 'changes_requested';
  end if;
  return reviewer_accept_feedback(p_assignment);
end $$;
revoke all on function reviewer_accept_feedback(uuid, text) from public, anon;
grant execute on function reviewer_accept_feedback(uuid, text) to authenticated;

-- 2. New papers: one "New paper to assign" email to each organizer and Chief Editor
--    (once per person), instead of a "No eligible reviewer" alarm to every admin.
do $m$
declare src text := pg_get_functiondef('route_submission(uuid,uuid)'::regprocedure);
begin
  src := replace(src, $r$    perform notify_role('admin', 'unassigned_alert', p_sub,
      format('[%s] No eligible reviewer for %s', e.short_name, s.ref),
      format('Submission %s is waiting in the track queue because no eligible reviewer is available. Open the staff workspace to assign it.', s.ref));$r$,
  $r$    perform queue_notification('unassigned_alert', p_sub, x.email,
      format('[%s] New paper to assign: %s', e.short_name, s.ref),
      format(E'A new paper, %s "%s", was submitted and needs a reviewer.\n\nSign in to the staff workspace and open the Assign papers tab to choose one.',
        s.ref, (select title from submission_versions where submission_id = s.id and version = s.current_version)))
    from (select distinct p.email from user_roles r join profiles p on p.id = r.user_id
          where r.active and r.role in ('admin', 'chief_editor') and p.email is not null) x;$r$);
  -- Assignment email names the paper and the due date.
  src := replace(src, $r$'A new abstract has been assigned to you for review. Sign in to the staff workspace to read it.'$r$,
    $r$format(E'Paper %s "%s" has been assigned to you for review. Please submit your review by %s.\n\nSign in to the staff workspace (Reviews tab) to read it.', s.ref, (select title from submission_versions where submission_id = s.id and version = s.current_version), to_char(case when s.submit_window = 'late' then e.late_review_due else e.review_due end, 'FMMonth FMDD, YYYY'))$r$);
  execute src;
end $m$;

do $m$
declare src text := pg_get_functiondef('admin_assign(uuid,uuid)'::regprocedure);
begin
  src := replace(src, $r$'An abstract has been assigned to you. Sign in to the staff workspace to review it.'$r$,
    $r$format(E'Paper %s "%s" has been assigned to you for review. Please submit your review by %s.\n\nSign in to the staff workspace (Reviews tab) to read it.', s.ref, (select title from submission_versions where submission_id = s.id and version = s.current_version), to_char(case when s.submit_window = 'late' then e.late_review_due else e.review_due end, 'FMMonth FMDD, YYYY'))$r$);
  execute src;
end $m$;

-- 3. The author portal shows the email the author actually received.
do $m$
declare src text := pg_get_functiondef('my_submission(uuid)'::regprocedure);
begin
  src := replace(src, $r$'message', d.author_message, 'sent_at', d.sent_at,$r$,
    $r$'message', d.author_message, 'email', case when d.state = 'sent' then nullif(btrim(d.author_email), '') end, 'sent_at', d.sent_at,$r$);
  execute src;
end $m$;
