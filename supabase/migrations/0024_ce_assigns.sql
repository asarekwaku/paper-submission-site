-- 0024: Chief Editors can assign papers to reviewers too (Assign papers tab).

do $m$
declare src text := pg_get_functiondef('admin_assign(uuid, uuid)'::regprocedure);
begin
  if position('chief_editor' in src) = 0 then
    execute replace(src, $r$if not (is_admin() or exists$r$, $r$if not (is_admin() or has_role('chief_editor') or exists$r$);
  end if;
end $m$;

create or replace function assign_queue()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_admin() or has_role('chief_editor')) then raise exception 'Not permitted' using errcode = '42501'; end if;
  return jsonb_build_object(
    'papers', (select coalesce(jsonb_agg(x order by x->>'ref'), '[]') from (
      select jsonb_build_object('id', s.id, 'ref', s.ref, 'title', coalesce(v.title, s.draft->>'title'), 'track_id', s.track_id,
        'review_state', s.review_state, 'reviewer_id', a.reviewer_id,
        'reviewer', (select coalesce(display_name, email) from profiles where id = a.reviewer_id),
        'due_date', a.due_date) x
      from submissions s
      left join submission_versions v on v.submission_id = s.id and v.version = s.current_version
      left join review_assignments a on a.submission_id = s.id and a.state = 'active'
      where s.status = 'submitted' and not has_sent_decision(s.id)) t),
    'reviewers', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(p.display_name, p.email),
        'open', (select count(*) from review_assignments a where a.reviewer_id = p.id and a.state = 'active')) order by coalesce(p.display_name, p.email)), '[]')
      from profiles p where exists (select 1 from user_roles r where r.user_id = p.id and r.role = 'reviewer' and r.active)));
end $$;
grant execute on function assign_queue() to authenticated;
