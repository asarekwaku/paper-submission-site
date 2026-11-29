-- Staff invites are applied only to accounts whose email address is confirmed.
-- Email-code sign-ups are created unconfirmed and confirmed when the code is
-- entered; Google and Microsoft sign-ins arrive confirmed only when the
-- provider vouches for the address. An account that merely claims an invited
-- address therefore never receives the invited role.

create or replace function apply_staff_invites(p_user uuid, p_email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update profiles set display_name = coalesce(display_name,
      (select max(i.display_name) from staff_invites i where i.email = lower(p_email)))
    where id = p_user;
  insert into user_roles(user_id, role, track_id, granted_by)
    select p_user, i.role, i.track_id, i.invited_by from staff_invites i where i.email = lower(p_email)
    on conflict do nothing;
  delete from staff_invites where email = lower(p_email);
end $$;
revoke all on function apply_staff_invites(uuid, text) from public, anon, authenticated;

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, email) values (new.id, lower(new.email)) on conflict (id) do nothing;
  if new.email_confirmed_at is not null then
    perform apply_staff_invites(new.id, new.email);
  end if;
  return new;
end $$;

create or replace function handle_user_confirmed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is not null and old.email_confirmed_at is null then
    perform apply_staff_invites(new.id, new.email);
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed after update of email_confirmed_at on auth.users
  for each row execute function handle_user_confirmed();
