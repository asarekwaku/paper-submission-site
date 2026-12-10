-- Chief Editors get an FYI email for each new submission (no ask to assign).
-- Organizers keep "New paper to assign". Anyone who is also an organizer gets only that one.
do $m$
declare src text := pg_get_functiondef('submit_submission(uuid)'::regprocedure);
begin
  src := replace(src, $r$  perform audit('submitted', 'submission', s.id::text, jsonb_build_object('version', v_ver, 'window', v_window));$r$,
  $r$  if v_ver = 1 then
    perform queue_notification('new_submission', s.id, x.email,
      format('[%s] New submission: %s', e.short_name, s.ref),
      format(E'A new paper was submitted.\n\nID: %s\nTitle: %s\nTrack: %s\n\nThis is for your information. The organizers will assign a reviewer, and you will be notified when the review is ready for your decision.',
        s.ref, d->>'title', coalesce((select name from tracks where id = s.track_id), '—')))
    from (select distinct p.email from user_roles r join profiles p on p.id = r.user_id
          where r.active and r.role = 'chief_editor' and p.email is not null
            and not exists (select 1 from user_roles a where a.user_id = r.user_id and a.role = 'admin' and a.active)) x;
  end if;
  perform audit('submitted', 'submission', s.id::text, jsonb_build_object('version', v_ver, 'window', v_window));$r$);
  execute src;
end $m$;
