-- Organizers preview the emails to authors before they go out, can untick a paper,
-- and can edit each email's subject and text.
-- p_kind: 'decision' (decision emails) or 'schedule' (presentation details).

-- Send one paper's email(s) the normal way. Internal only.
create or replace function author_email_send_one(p_kind text, p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare d decisions;
begin
  if p_kind = 'schedule' then
    return release_schedule(p_id);
  elsif p_kind = 'decision' then
    select * into d from decisions where id = p_id;
    if d.id is null or d.state = 'sent' then return false; end if;
    perform release_decision(d.id);
    return true;
  end if;
  raise exception 'Unknown email type' using errcode = '22023';
end $$;
revoke all on function author_email_send_one(text, uuid) from public, anon, authenticated;

-- The author emails a send would queue right now for one paper (this transaction only).
create or replace function author_emails_queued(p_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'to', recipient, 'subject', subject, 'body', body) order by kind), '[]'::jsonb)
  from notifications
  where entity_id = p_id and created_at = now() and state = 'queued'
    and kind in ('decision_released', 'format_released', 'schedule_released');
$$;
revoke all on function author_emails_queued(uuid) from public, anon, authenticated;

-- Preview: run each send, read the emails it would queue, then undo it. Nothing is sent.
create or replace function preview_author_emails(p_kind text, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_ok boolean; v_mails jsonb; v_err text; v_out jsonb := '[]'::jsonb;
begin
  if not is_admin() then raise exception 'Only organizers send emails to authors.' using errcode = '42501'; end if;
  foreach v_id in array coalesce(p_ids, '{}') loop
    v_ok := false; v_mails := '[]'::jsonb; v_err := null;
    begin
      v_ok := author_email_send_one(p_kind, v_id);
      v_mails := author_emails_queued(v_id);
      raise exception 'preview' using errcode = 'MSPRV';
    exception
      when sqlstate 'MSPRV' then null;
      when others then v_err := sqlerrm;
    end;
    v_out := v_out || jsonb_build_object('id', v_id, 'ok', v_ok and v_err is null, 'error', v_err, 'emails', v_mails,
      'ref', (select s.ref from decisions d join submissions s on s.id = d.submission_id where d.id = v_id),
      'title', (select sv.title from decisions d join submissions s on s.id = d.submission_id
                join submission_versions sv on sv.submission_id = s.id and sv.version = s.current_version where d.id = v_id));
  end loop;
  return v_out;
end $$;
grant execute on function preview_author_emails(text, uuid[]) to authenticated;

-- Send the ticked papers. p_items: [{id, emails: [{kind, subject, body}]}].
-- An edited subject or text replaces the generated one before the email goes out.
create or replace function send_author_emails(p_kind text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare it jsonb; em jsonb; v_id uuid; n int := 0; v_failed jsonb := '[]'::jsonb; v_edited boolean;
begin
  if not is_admin() then raise exception 'Only organizers send emails to authors.' using errcode = '42501'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_id := (it->>'id')::uuid; v_edited := false;
    begin
      if author_email_send_one(p_kind, v_id) then
        for em in select * from jsonb_array_elements(coalesce(it->'emails', '[]'::jsonb)) loop
          if btrim(coalesce(em->>'subject', '')) <> '' and btrim(coalesce(em->>'body', '')) <> '' then
            update notifications set subject = btrim(em->>'subject'), body = btrim(em->>'body', E' \n')
             where entity_id = v_id and kind = em->>'kind' and created_at = now() and state = 'queued'
               and (subject, body) is distinct from (btrim(em->>'subject'), btrim(em->>'body', E' \n'));
            if found then v_edited := true; end if;
          end if;
        end loop;
        if v_edited then perform audit('author_email_edited', 'decision', v_id::text, jsonb_build_object('kind', p_kind)); end if;
        n := n + 1;
      end if;
    exception when others then
      v_failed := v_failed || jsonb_build_object('id', v_id, 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('ok', true, 'sent', n, 'failed', v_failed);
end $$;
grant execute on function send_author_emails(text, jsonb) to authenticated;
