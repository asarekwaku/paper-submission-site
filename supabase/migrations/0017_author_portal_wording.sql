-- "Student portal" is now the "author portal" (the same login serves authors,
-- reviewers and Chief Editors). Rewrite the wording in every queued email in one
-- place, where emails are queued. Safe to run more than once.
create or replace function queue_notification(p_kind text, p_entity uuid, p_to text, p_subject text, p_body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_to is null then return null; end if;
  p_subject := replace(p_subject, '[MATC 2027]', '[MASTC 2027]');
  p_body := replace(p_body, 'Mid-Atlantic Transportation Conference', 'Mid-Atlantic Student Transportation Conference');
  p_body := replace(replace(p_body, 'student portal', 'author portal'), 'Student Portal', 'Author Portal');
  insert into notifications(kind, entity_id, recipient, subject, body)
  values (p_kind, p_entity, p_to, p_subject, p_body)
  on conflict do nothing
  returning id into v_id;
  return v_id;
end $$;
