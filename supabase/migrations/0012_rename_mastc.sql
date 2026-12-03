-- Rename the conference to the Mid-Atlantic Student Transportation Conference
-- (MASTC 2027), hosted by the Department of Civil and Environmental
-- Engineering, University of Maryland.

alter table event_settings
  alter column name set default 'Mid-Atlantic Student Transportation Conference 2027',
  alter column short_name set default 'MASTC 2027';

update event_settings
   set name = 'Mid-Atlantic Student Transportation Conference 2027',
       short_name = 'MASTC 2027'
 where name = 'Mid-Atlantic Transportation Conference 2027'
    or short_name = 'MATC 2027';

-- Email subjects are written as '[MATC 2027] ...' inside many workflow
-- functions. Rewrite the prefix in one place, where every email is queued.
-- Reference numbers (MATC27-0001) are left unchanged so existing receipts stay valid.
create or replace function queue_notification(p_kind text, p_entity uuid, p_to text, p_subject text, p_body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_to is null then return null; end if;
  p_subject := replace(p_subject, '[MATC 2027]', '[MASTC 2027]');
  p_body := replace(p_body, 'Mid-Atlantic Transportation Conference', 'Mid-Atlantic Student Transportation Conference');
  insert into notifications(kind, entity_id, recipient, subject, body)
  values (p_kind, p_entity, p_to, p_subject, p_body)
  on conflict do nothing
  returning id into v_id;
  return v_id;
end $$;
