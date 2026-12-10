-- 0029: ce_queue() used to return an empty list to anyone without the Chief Editor role,
-- so a page whose browser sign-in had switched to another account showed
-- "Nothing is waiting for your decision". It now raises a clear error instead.
do $m$
declare src text := pg_get_functiondef('public.ce_queue()'::regprocedure);
begin
  if position('Chief Editor role required' in src) > 0 then return; end if;
  if position('LANGUAGE sql' in src) = 0 or position(E'AS $function$\n  select coalesce' in src) = 0
     or position(E'''sent'')\n$function$' in src) = 0 then
    raise exception 'ce_queue() is not in the expected shape';
  end if;
  src := replace(src, 'LANGUAGE sql', 'LANGUAGE plpgsql');
  src := replace(src, E'AS $function$\n  select coalesce',
    E'AS $function$\nbegin\n  if not has_role(''chief_editor'') then\n    raise exception ''Chief Editor role required. This browser may be signed in as a different account; reload the page.'' using errcode = ''42501'';\n  end if;\n  return (select coalesce');
  src := replace(src, E'''sent'')\n$function$', E'''sent''));\nend\n$function$');
  execute src;
end $m$;
