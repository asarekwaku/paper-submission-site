-- Presentation details email greets the presenter by name instead of "Dear Author".
do $m$
declare src text := pg_get_functiondef('release_schedule(uuid)'::regprocedure);
begin
  if position('v_name' in src) > 0 then return; end if;
  src := replace(src, $r$v_title text; v_oral boolean;$r$, $r$v_title text; v_name text; v_oral boolean;$r$);
  src := replace(src, $r$  select title into v_title from submission_versions$r$,
    $r$  select title, coalesce(nullif(btrim(content->>'presenter_name'), ''), 'Author') into v_title, v_name from submission_versions$r$);
  src := replace(src, $r$format(E'Dear Author,\n\nWe are pleased to confirm that your abstract %s,$r$,
    $r$format(E'Dear %s,\n\nWe are pleased to confirm that your abstract %s,$r$);
  src := replace(src, $r$      s.ref, coalesce(v_title, ''), case when v_oral$r$, $r$      v_name, s.ref, coalesce(v_title, ''), case when v_oral$r$);
  if position('v_name, s.ref' in src) = 0 or position('Dear %s' in src) = 0 or position('into v_title, v_name' in src) = 0 then
    raise exception 'release_schedule anchors not found'; end if;
  execute src;
end $m$;
