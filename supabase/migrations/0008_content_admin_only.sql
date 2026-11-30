-- Website content (page text, dates, speakers, program, tracks, files) is
-- edited by administrators only. The Communications editor role no longer
-- grants access. Every content policy and the public-files storage policy
-- call can_edit_content(), so this one change covers them all.
create or replace function can_edit_content() returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin()
$$;
