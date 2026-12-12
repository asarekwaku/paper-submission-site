-- Only organizers send decisions to authors.
-- Reviewers and Chief Editors finalize decisions; an organizer releases each one
-- (or all at once) from the staff workspace. Nothing is released automatically.

-- Patch an existing function body: replace one exact piece of text, and fail
-- loudly if that text is not there (so a drifted definition is never half-edited).
create or replace function pg_temp.patch_fn(p_sig text, p_old text, p_new text)
returns void language plpgsql as $$
declare v_def text := pg_get_functiondef(p_sig::regprocedure);
begin
  if position(p_old in v_def) = 0 then
    raise exception 'patch_fn: text not found in %', p_sig;
  end if;
  execute replace(v_def, p_old, p_new);
end $$;

-- Chief Editor's final decision no longer releases it.
select pg_temp.patch_fn('public.ce_finalize(uuid,text,text,boolean)',
$x$  if release_open() or d.kind <> 'initial' then
    perform release_decision(d.id);
    v_released := true;
  end if;
$x$, '');
select pg_temp.patch_fn('public.ce_finalize(uuid,text,text,boolean)',
$x$' It will be released to the author on the decision date.'$x$,
$x$' The organizers will send it to the author.'$x$);

-- Reviewer accepting the Chief Editor's decision no longer releases it.
select pg_temp.patch_fn('public.reviewer_accept_feedback(uuid)',
$x$  if release_open() or d.kind <> 'initial' then
    perform release_decision(d.id);
    v_released := true;
  end if;
$x$, '');
select pg_temp.patch_fn('public.reviewer_accept_feedback(uuid)',
$x$'It will be released to the author automatically on the decision date.'$x$,
$x$'The organizers will send it to the author.'$x$);

-- Reviewers can no longer email authors.
create or replace function reviewer_send_to_author(p_assignment uuid, p_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Only organizers send decisions to authors.' using errcode = '42501';
end $$;

-- Release one decision: organizers only, any time.
create or replace function ce_send_decision(p_decision uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions;
begin
  if not is_admin() then raise exception 'Only organizers send decisions to authors.' using errcode = '42501'; end if;
  select * into d from decisions where id = p_decision;
  if d.id is null then raise exception 'Not found' using errcode = '42501'; end if;
  if d.state = 'sent' then return jsonb_build_object('ok', true, 'repeat', true); end if;
  perform release_decision(d.id);
  return jsonb_build_object('ok', true);
end $$;

-- Release every finalized decision: organizers only.
create or replace function ce_send_all()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if not is_admin() then raise exception 'Only organizers send decisions to authors.' using errcode = '42501'; end if;
  for r in select d.id from decisions d join submissions s on s.id = d.submission_id
           where d.state = 'approved' and d.approved_revision = d.revision and s.status = 'submitted' and d.version = s.current_version loop
    perform release_decision(r.id); n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'sent', n);
end $$;

-- The 15-minute job no longer releases decisions (format notices are unchanged).
select pg_temp.patch_fn('public.auto_release()',
$x$  if release_open() then
    for r in select d.id from decisions d join submissions s on s.id = d.submission_id
             where d.state = 'approved' and d.approved_revision = d.revision and s.status = 'submitted' and d.version = s.current_version loop
      begin
        perform release_decision(r.id); n_dec := n_dec + 1;
      exception when others then
        perform audit('auto_release_failed', 'decision', r.id::text, jsonb_build_object('error', sqlerrm));
      end;
    end loop;
  end if;
$x$, '');

-- The status board carries the decision id so organizers can send from it.
select pg_temp.patch_fn('public.status_board()',
$x$'id', s.id, 'ref', s.ref,$x$,
$x$'id', s.id, 'decision_id', d.id, 'ref', s.ref,$x$);

-- release_decision is only reachable through the functions above.
revoke execute on function release_decision(uuid) from public, anon, authenticated;
