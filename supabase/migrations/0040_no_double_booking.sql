-- 0040: the same venue/room can't hold two presentations at overlapping times.
-- Orals clash on same day + room + overlapping time. Two posters in the same room
-- and time only clash when they share the zone and poster number.

do $m$
declare src text := pg_get_functiondef('set_presentation_slot(uuid,date,time,time,text,text,text,text)'::regprocedure);
begin
  if position('Already assigned' in src) > 0 then return; end if;
  src := replace(src, $r$declare d decisions;$r$, $r$declare d decisions; v_clash text;$r$);
  src := replace(src, $r$  update decisions set pres_day = p_day$r$,
    $r$  if p_day is not null and p_start is not null and nullif(btrim(p_room), '') is not null then
    select string_agg(s2.ref || coalesce(' (' || to_char(o.pres_start, 'FMHH12:MI AM') || coalesce('–' || to_char(o.pres_end, 'FMHH12:MI AM'), '') || ')', ''), ', ' order by o.pres_start)
      into v_clash
    from decisions o join submissions s2 on s2.id = o.submission_id
    where o.id <> d.id and o.state = 'sent' and is_accepted(o.outcome) and o.response is distinct from 'declined'
      and s2.status = 'submitted'
      and o.pres_day = p_day and o.pres_start is not null
      and lower(btrim(o.pres_room)) = lower(btrim(p_room))
      and p_start < coalesce(o.pres_end, o.pres_start + interval '1 minute')
      and o.pres_start < coalesce(p_end, p_start + interval '1 minute')
      and (d.outcome <> 'accepted_poster' or o.outcome <> 'accepted_poster'
        or (nullif(btrim(p_poster_no), '') is not null
          and lower(btrim(o.poster_number)) = lower(btrim(p_poster_no))
          and lower(coalesce(btrim(o.pres_zone), '')) = lower(coalesce(btrim(p_zone), ''))));
    if v_clash is not null then
      raise exception 'Already assigned: % at that time is taken by %.', btrim(p_room), v_clash using errcode = 'P0001';
    end if;
  end if;
  update decisions set pres_day = p_day$r$);
  if position('Already assigned' in src) = 0 then raise exception 'set_presentation_slot anchor not found'; end if;
  execute src;
end $m$;
