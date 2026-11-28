-- Staff invites can carry the person's full name, which is copied to their
-- profile the first time they sign in.

alter table staff_invites add column if not exists display_name text;

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, email, display_name)
    values (new.id, lower(new.email),
            (select max(i.display_name) from staff_invites i where i.email = lower(new.email)))
    on conflict (id) do nothing;
  insert into user_roles(user_id, role, track_id, granted_by)
    select new.id, i.role, i.track_id, i.invited_by from staff_invites i where i.email = lower(new.email)
    on conflict do nothing;
  delete from staff_invites where email = lower(new.email);
  return new;
end $$;
