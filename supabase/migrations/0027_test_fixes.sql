-- Fixes from the 10-case end-to-end test (2026-12-10).

-- 1. A revised abstract goes back to the same reviewer (if still eligible).
-- 5. The organizer alert says why a paper needs a reviewer (new, revised, conflict).
do $m$
declare src text := pg_get_functiondef('route_submission(uuid,uuid)'::regprocedure);
begin
  src := replace(src, $r$  select p.user_id into v_rev
  from reviewer_pool p$r$, $r$  if p_prefer is not null and p_prefer <> s.owner
     and exists (select 1 from user_roles where user_id = p_prefer and role = 'reviewer' and active)
     and not exists (select 1 from conflicts c where c.submission_id = p_sub and c.reviewer_id = p_prefer) then
    v_rev := p_prefer;
  end if;
  if v_rev is null then
  select p.user_id into v_rev
  from reviewer_pool p$r$);
  src := replace(src, $r$    p.user_id
  limit 1;$r$, $r$    p.user_id
  limit 1;
  end if;$r$);
  src := replace(src, $r$      format('[%s] New paper to assign: %s', e.short_name, s.ref),
      format(E'A new paper, %s "%s", was submitted and needs a reviewer.\n\nSign in to the staff workspace and open the Assign papers tab to choose one.',
        s.ref, (select title from submission_versions where submission_id = s.id and version = s.current_version)))$r$,
  $r$      format('[%s] %s: %s', e.short_name,
        case v_why when 'conflict' then 'Paper to reassign' when 'superseded' then 'Revised paper to assign' else 'New paper to assign' end, s.ref),
      format(E'%s\n\nSign in to the staff workspace and open the Assign papers tab to choose a reviewer.',
        case v_why
          when 'conflict' then format('The reviewer of %s "%s" declared a conflict of interest, so it needs a new reviewer.', s.ref, v_title)
          when 'superseded' then format('The author submitted a revised version of %s "%s", and its previous reviewer is no longer available, so it needs a reviewer.', s.ref, v_title)
          else format('A new paper, %s "%s", was submitted and needs a reviewer.', s.ref, v_title) end))$r$);
  src := replace(src, $r$declare s submissions; v_rev uuid; v_id uuid; e event_settings;$r$,
    $r$declare s submissions; v_rev uuid; v_id uuid; e event_settings; v_why text; v_title text;$r$);
  src := replace(src, $r$  if v_rev is null then
    update submissions set review_state = 'queue' where id = p_sub;$r$,
    $r$  if v_rev is null then
    select state into v_why from review_assignments where submission_id = p_sub and state <> 'active' order by ended_at desc nulls last limit 1;
    select title into v_title from submission_versions where submission_id = s.id and version = s.current_version;
    update submissions set review_state = 'queue' where id = p_sub;$r$);
  if position('v_why' in src) = 0 or position('v_rev := p_prefer' in src) = 0 then raise exception 'route_submission anchors not found'; end if;
  execute src;
end $m$;

-- 2. Organizers are told when an author answers a clarification.
do $m$
declare src text := pg_get_functiondef('respond_clarification(uuid,text)'::regprocedure);
begin
  src := replace(src, $r$  perform audit('clarification_answered', 'submission', s.id::text);$r$,
  $r$  perform audit('clarification_answered', 'submission', s.id::text);
  perform queue_notification('clarification_answered', c.id, x.email,
    format('[MASTC 2027] Author answered your clarification: %s', s.ref),
    format(E'The author of %s answered your clarification request.\n\nYour question:\n%s\n\nAuthor''s answer:\n%s\n\nSign in to the staff workspace (Submissions tab) to see the paper.', s.ref, c.message, left(btrim(p_response), 4000)))
  from (select distinct p.email from user_roles r join profiles p on p.id = r.user_id
        where r.active and r.role = 'admin' and p.email is not null) x;$r$);
  if position('clarification_answered'', c.id' in src) = 0 then raise exception 'respond_clarification anchor not found'; end if;
  execute src;
end $m$;

-- 4. Papers whose author declined are not offered for scheduling.
do $m$
declare src text := pg_get_functiondef('schedule_queue()'::regprocedure);
begin
  src := replace(src, $r$where d.state = 'sent' and is_accepted(d.outcome)) t);$r$,
    $r$where d.state = 'sent' and is_accepted(d.outcome) and d.response is distinct from 'declined' and s.status = 'submitted') t);$r$);
  if position('distinct from ''declined''' in src) = 0 then raise exception 'schedule_queue anchor not found'; end if;
  execute src;
end $m$;
do $m$
declare src text := pg_get_functiondef('set_presentation_slot(uuid,date,time,time,text,text,text,text)'::regprocedure);
begin
  src := replace(src, $r$  if p_day is not null and p_end is not null$r$,
    $r$  if d.response = 'declined' then raise exception 'The presenter declined, so this paper is not scheduled.' using errcode = 'P0001'; end if;
  if p_day is not null and p_end is not null$r$);
  if position('presenter declined' in src) = 0 then raise exception 'set_presentation_slot anchor not found'; end if;
  execute src;
end $m$;

-- 6. The reviewer is told when a paper they were reviewing is withdrawn.
do $m$
declare src text := pg_get_functiondef('withdraw_submission(uuid)'::regprocedure);
begin
  src := replace(src, $r$  perform end_assignment(s.id, 'withdrawn');$r$,
    $r$  perform queue_notification('withdrawn', a.id, p.email,
      format('[MASTC 2027] Paper withdrawn: %s', s.ref),
      format(E'The author withdrew %s "%s". You no longer need to review it.', s.ref,
        coalesce((select title from submission_versions where submission_id = s.id and version = s.current_version), s.draft->>'title')))
    from review_assignments a join profiles p on p.id = a.reviewer_id
    where a.submission_id = s.id and a.state = 'active' and p.email is not null;
  perform end_assignment(s.id, 'withdrawn');$r$);
  if position('Paper withdrawn' in src) = 0 then raise exception 'withdraw anchor not found'; end if;
  execute src;
end $m$;
