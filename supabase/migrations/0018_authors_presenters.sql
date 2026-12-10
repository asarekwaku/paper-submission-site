-- Author form changes (bb, 2026-12-10):
--   * Each author has First name and Surname in separate boxes, plus email.
--   * No affiliation and no faculty advisor.
--   * At most three authors. Each author is "Author" or "Author & presenter".
--     One extra Co-presenter who is not an author may be added.
--     At most two presenters in total, at least one.
--   * One author is the corresponding author. Every email to the author side
--     (receipt, clarification, decision, format, schedule) goes to that address.
-- Also restores security_invoker on public_settings (0016 replaced the view and
-- dropped it) and lets visitors read the two new public columns.
-- Safe to run more than once.

create or replace function clean_person(a jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'first_name', nullif(left(btrim(a->>'first_name'), 100), ''),
    'surname', nullif(left(btrim(a->>'surname'), 100), ''),
    'email', nullif(lower(left(btrim(a->>'email'), 200)), ''),
    'name', coalesce(nullif(btrim(concat_ws(' ', nullif(btrim(a->>'first_name'), ''), nullif(btrim(a->>'surname'), ''))), ''),
                     nullif(left(btrim(a->>'name'), 200), ''))))
$$;

create or replace function clean_draft(d jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  with au as (
    select public.clean_person(a) || jsonb_build_object('presenter', coalesce((a->>'presenter')::boolean, false)) as p, n
    from jsonb_array_elements(case when jsonb_typeof(d->'authors') = 'array' then d->'authors' else '[]'::jsonb end) with ordinality x(a, n)
    where n <= 3),
  cp as (select case when jsonb_typeof(d->'copresenter') = 'object' then public.clean_person(d->'copresenter') end as p),
  pres as (
    select p from au where (p->>'presenter')::boolean
    union all select p from cp where p is not null and p <> '{}'::jsonb)
  select jsonb_strip_nulls(jsonb_build_object(
    'title', left(btrim(d->>'title'), 400),
    'authors', (select coalesce(jsonb_agg(p order by n), '[]'::jsonb) from au),
    'copresenter', (select nullif(p, '{}'::jsonb) from cp),
    'corresponding', case when (d->>'corresponding') ~ '^[0-2]$' then (d->>'corresponding')::int end,
    'presenter_name', (select nullif(string_agg(p->>'name', ' and '), '') from pres),
    'presenter_email', (select p->>'email' from pres limit 1),
    'student_status', d->>'student_status',
    'track_id', case when (d->>'track_id') ~ '^\d+$' then (d->>'track_id')::int end,
    'secondary_topic', left(btrim(d->>'secondary_topic'), 200),
    'abstract', left(d->>'abstract', 6000),
    'ongoing', coalesce((d->>'ongoing')::boolean, false),
    'attachment_path', left(d->>'attachment_path', 500),
    'attachment_name', left(d->>'attachment_name', 200),
    'confirm_student', coalesce((d->>'confirm_student')::boolean, false),
    'confirm_coauthors', coalesce((d->>'confirm_coauthors')::boolean, false)
  ))
$$;

create or replace function validate_draft(d jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e jsonb := '{}'::jsonb; lim int; wc int; a jsonb; i int := 0; n_auth int; n_pres int := 0; v_corr int; cp jsonb := d->'copresenter';
        email_re text := '^[^@\s]+@[^@\s]+\.[^@\s]+$';
begin
  select word_limit into lim from event_settings where id = 1;
  if coalesce(d->>'title', '') = '' then e := e || '{"title":"Enter a title."}'; end if;
  n_auth := jsonb_array_length(coalesce(d->'authors', '[]'));
  if n_auth = 0 then
    e := e || '{"authors":"Add at least one author."}';
  elsif n_auth > 3 then
    e := e || '{"authors":"At most three authors."}';
  else
    for a in select * from jsonb_array_elements(d->'authors') loop
      i := i + 1;
      if coalesce(a->>'first_name', '') = '' or coalesce(a->>'surname', '') = '' then
        e := e || jsonb_build_object('authors', format('Author %s needs a first name and a surname.', i));
      elsif coalesce(a->>'email', '') <> '' and a->>'email' !~ email_re then
        e := e || jsonb_build_object('authors', format('Author %s has an invalid email.', i));
      end if;
      if coalesce((a->>'presenter')::boolean, false) then n_pres := n_pres + 1; end if;
    end loop;
  end if;
  if cp is not null and cp <> '{}'::jsonb then
    if coalesce(cp->>'first_name', '') = '' or coalesce(cp->>'surname', '') = '' or coalesce(cp->>'email', '') !~ email_re then
      e := e || '{"copresenter":"The co-presenter needs a first name, a surname and a valid email."}';
    end if;
    n_pres := n_pres + 1;
  end if;
  if n_pres = 0 then e := e || '{"presenters":"Mark at least one author as presenter."}';
  elsif n_pres > 2 then e := e || '{"presenters":"There can be at most two presenters."}'; end if;
  v_corr := (d->>'corresponding')::int;
  if v_corr is null or v_corr >= n_auth then
    e := e || '{"corresponding":"Choose the corresponding author."}';
  elsif coalesce(d->'authors'->v_corr->>'email', '') !~ email_re then
    e := e || '{"corresponding":"The corresponding author needs a valid email. All notifications go to it."}';
  end if;
  if coalesce(d->>'student_status', '') not in ('undergraduate','masters','doctoral') then e := e || '{"student_status":"Select the presenter''s student status."}'; end if;
  if not exists (select 1 from tracks where id = (d->>'track_id')::int and active) then e := e || '{"track_id":"Choose a primary track."}'; end if;
  wc := word_count(d->>'abstract');
  if wc = 0 then e := e || '{"abstract":"Enter the abstract text."}';
  elsif wc > lim then e := e || jsonb_build_object('abstract', format('The abstract has %s words; the limit is %s.', wc, lim)); end if;
  if not coalesce((d->>'confirm_student')::boolean, false) then e := e || '{"confirm_student":"Confirm that the presenters are students."}'; end if;
  if not coalesce((d->>'confirm_coauthors')::boolean, false) then e := e || '{"confirm_coauthors":"Confirm that all coauthors approved this submission."}'; end if;
  return e;
end $$;

-- Blind review hides every name and email.
create or replace function packet(p_sub uuid, p_version int, p_blind boolean) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when p_blind then
    v.content - 'authors' - 'copresenter' - 'corresponding' - 'presenter_name' - 'presenter_email' - 'presenter_affiliation' - 'advisor' - 'advisor_email' - 'attachment_path' - 'attachment_name' - 'confirm_student' - 'confirm_coauthors'
  else v.content - 'confirm_student' - 'confirm_coauthors' end
  || jsonb_build_object('ref', s.ref, 'version', v.version, 'word_count', v.word_count, 'submitted_at', v.created_at,
                        'track_name', (select name from tracks where id = v.track_id))
  from submission_versions v join submissions s on s.id = v.submission_id
  where v.submission_id = p_sub and v.version = p_version
$$;

-- The corresponding author's email for a submission (latest submitted version, else the draft).
create or replace function corresponding_email(p_sub uuid) returns text
language sql stable security definer set search_path = public as $$
  select nullif(c->'authors'->((c->>'corresponding')::int)->>'email', '')
  from (select coalesce((select v.content from submission_versions v where v.submission_id = s.id and v.version = s.current_version), s.draft) c
        from submissions s where s.id = p_sub) x
  where (c->>'corresponding') ~ '^\d+$'
$$;
revoke all on function corresponding_email(uuid) from public, anon, authenticated;

-- Every author-side email goes to the corresponding author.
create or replace function queue_notification(p_kind text, p_entity uuid, p_to text, p_subject text, p_body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_sub uuid; v_corr text;
begin
  if p_kind in ('submission_received','clarification_requested') then
    v_sub := p_entity;
  elsif p_kind in ('decision_released','format_released','schedule_released') then
    select submission_id into v_sub from decisions where id = p_entity;
  end if;
  if v_sub is not null then
    v_corr := corresponding_email(v_sub);
    if v_corr ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then p_to := v_corr; end if;
  end if;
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

alter view public_settings set (security_invoker = true);
grant select (staged_notices, formats_release_at) on event_settings to anon;
