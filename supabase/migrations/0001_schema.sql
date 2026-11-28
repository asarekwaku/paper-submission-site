-- Mid-Atlantic Transportation Conference 2027 - abstract portal schema
-- Target: Supabase (Postgres 15+). All writes from browsers go through
-- SECURITY DEFINER functions below, which enforce windows, ownership and roles
-- on the server. Direct table access is limited by row-level security.

create extension if not exists pgcrypto;

-- ----------------------------- Roles -----------------------------
do $$ begin
  create type app_role as enum ('admin','chief_editor','reviewer','track_chair','comms_editor');
exception when duplicate_object then null; end $$;

create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  created_at timestamptz not null default now()
);

create table if not exists user_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role app_role not null,
  track_id int,                       -- scope for track_chair
  active boolean not null default true,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

-- Staff are invite-only: an admin records the email; the role is applied
-- when that person first signs in (or immediately if they already exist).
create table if not exists staff_invites (
  email text not null,
  role app_role not null,
  track_id int,
  invited_by uuid,
  created_at timestamptz not null default now(),
  primary key (email, role)
);

-- ----------------------------- Event configuration -----------------------------
create table if not exists event_settings (
  id int primary key default 1 check (id = 1),
  name text not null default 'Mid-Atlantic Transportation Conference 2027',
  short_name text not null default 'MATC 2027',
  tagline text,
  venue text not null default 'James Clark Auditorium',
  venue_detail text not null default 'University of Maryland, College Park',
  day1 date not null default '2027-04-02',
  day2 date not null default '2027-04-03',
  -- Windows are stored in UTC. Deadline is an EXCLUSIVE cutoff.
  call_opens timestamptz not null default '2026-12-07 00:00 America/New_York',
  deadline timestamptz not null default '2027-01-30 00:00 America/New_York',
  late_enabled boolean not null default false,
  late_opens timestamptz default '2027-01-30 00:00 America/New_York',
  late_closes timestamptz default '2027-02-13 00:00 America/New_York',
  late_review_due date default '2027-02-17',
  review_due date not null default '2027-02-12',
  decisions_release_at timestamptz default '2027-02-19 09:00 America/New_York',
  confirm_deadline timestamptz not null default '2027-03-13 00:00 America/New_York',
  word_limit int not null default 300,
  max_submissions_per_author int,          -- null = no limit
  eligible_email_domains text[],           -- null/empty = any verified address
  blind_review boolean not null default false,
  require_admin_mfa boolean not null default true,
  registration_url text,
  materials_url text,
  mailbox text,
  accessibility_contact text,
  topics_pdf_url text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into event_settings (id) values (1) on conflict do nothing;

create table if not exists tracks (
  id int primary key,
  name text not null,
  summary text,
  topics text,
  active boolean not null default true,
  sort int not null default 0
);

create table if not exists milestones (
  id serial primary key,
  label text not null,
  date_text text not null,
  sort int not null default 0,
  emphasis boolean not null default false,
  published boolean not null default true
);

-- Editable page copy, with separate draft and published bodies.
create table if not exists content_blocks (
  key text primary key,
  title text,
  body_draft text,
  body_published text,
  published_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table if not exists speakers (
  id serial primary key,
  name text not null,
  title text,
  affiliation text,
  bio text,
  talk_title text,
  role_label text,                 -- e.g. Research keynote
  photo_url text,
  photo_alt text,
  sort int not null default 0,
  published boolean not null default false
);

create table if not exists sessions (
  id serial primary key,
  day date not null,
  start_time time,
  end_time time,
  title text not null,
  session_type text not null default 'general'
    check (session_type in ('general','keynote','oral','poster','break','registration','ceremony')),
  room text,
  presenter text,
  notes text,
  sort int not null default 0,
  published boolean not null default false
);

-- ----------------------------- Submissions -----------------------------
create sequence if not exists submission_ref_seq start 1;

create table if not exists submissions (
  id uuid primary key default gen_random_uuid(),
  ref text unique,
  owner uuid not null references auth.users(id) on delete cascade,
  client_token uuid unique,
  status text not null default 'draft' check (status in ('draft','submitted','withdrawn')),
  review_state text not null default 'none'
    check (review_state in ('none','queue','assigned','awaiting_ce','changes_requested','approved','sent')),
  submit_window text check (submit_window in ('regular','late')),
  draft jsonb not null default '{}'::jsonb,
  draft_updated_at timestamptz,
  current_version int not null default 0,
  track_id int references tracks(id),
  screening jsonb,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  updated_at timestamptz not null default now(),
  withdrawn_at timestamptz
);
create index if not exists submissions_owner_idx on submissions(owner);

create table if not exists submission_versions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references submissions(id) on delete cascade,
  version int not null,
  content jsonb not null,
  title text not null,
  track_id int not null references tracks(id),
  word_count int not null,
  created_at timestamptz not null default now(),
  unique (submission_id, version)
);

create table if not exists reviewer_pool (
  track_id int not null references tracks(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  active boolean not null default true,
  primary key (track_id, user_id)
);

create table if not exists conflicts (
  submission_id uuid not null references submissions(id) on delete cascade,
  reviewer_id uuid not null references auth.users(id) on delete cascade,
  note text,
  declared_at timestamptz not null default now(),
  primary key (submission_id, reviewer_id)
);

create table if not exists review_assignments (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references submissions(id) on delete cascade,
  version int not null,
  reviewer_id uuid not null references auth.users(id),
  assigned_by uuid,                    -- null = automatic routing
  state text not null default 'active'
    check (state in ('active','conflict','reassigned','superseded','withdrawn')),
  due_date date,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
-- Exclusive assignment: at most one active reviewer per submission.
create unique index if not exists one_active_assignment
  on review_assignments(submission_id) where state = 'active';

create table if not exists reviews (
  assignment_id uuid primary key references review_assignments(id) on delete cascade,
  relevance int check (relevance between 1 and 5),
  objective int check (objective between 1 and 5),
  method int check (method between 1 and 5),
  findings int check (findings between 1 and 5),
  clarity int check (clarity between 1 and 5),
  confidential_notes text,
  updated_at timestamptz not null default now()
);

create table if not exists decisions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references submissions(id) on delete cascade,
  assignment_id uuid not null references review_assignments(id),
  version int not null,
  kind text not null default 'initial' check (kind in ('initial','promotion','correction')),
  outcome text check (outcome in ('accepted_oral','accepted_poster','waitlisted','declined')),
  author_message text,
  decline_rationale text,
  revision int not null default 0,
  state text not null default 'draft'
    check (state in ('draft','awaiting_ce','changes_requested','approved','sent','invalidated')),
  ce_comment text,
  ce_id uuid,
  ce_at timestamptz,
  approved_revision int,
  confirm_deadline timestamptz,
  sent_by uuid,
  sent_at timestamptz,
  response text check (response in ('confirmed','declined')),
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists one_open_decision
  on decisions(assignment_id) where state in ('draft','awaiting_ce','changes_requested','approved');

create table if not exists clarifications (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references submissions(id) on delete cascade,
  message text not null,
  due_at timestamptz not null,
  allow_revision boolean not null default false,
  requested_by uuid,
  created_at timestamptz not null default now(),
  response text,
  responded_at timestamptz,
  cancelled_at timestamptz
);

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  entity_id uuid,
  recipient text not null,
  subject text not null,
  body text not null,
  state text not null default 'queued' check (state in ('queued','sent','failed')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create unique index if not exists one_notification_per_decision
  on notifications(entity_id, kind) where kind = 'decision_released';

create table if not exists audit_log (
  id bigserial primary key,
  actor uuid,
  action text not null,
  entity text,
  entity_id text,
  details jsonb,
  at timestamptz not null default now()
);

-- ----------------------------- Helpers -----------------------------
create or replace function has_role(r app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles where user_id = auth.uid() and role = r and active)
$$;

-- Admin actions require MFA (aal2) unless switched off in settings.
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select has_role('admin') and (
    not (select require_admin_mfa from event_settings where id = 1)
    or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2')
$$;

create or replace function is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles where user_id = auth.uid() and active)
$$;

create or replace function can_edit_content() returns boolean
language sql stable security definer set search_path = public as $$
  select has_role('comms_editor') or is_admin()
$$;

create or replace function my_email() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select email from profiles where id = auth.uid()), auth.jwt() ->> 'email')
$$;

-- Words are nonempty whitespace-delimited tokens. The browser normalises the
-- same Unicode spaces before counting, so client and server agree.
create or replace function word_count(t text) returns int
language sql immutable as $$
  select case when t is null or translate(t, E'\u00a0\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000', '               ') ~ '^[ \t\n\r\f\v]*$' then 0
    else coalesce(array_length(regexp_split_to_array(
      btrim(translate(t, E'\u00a0\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000', '               '), E' \t\n\r\f\v'),
      E'[ \t\n\r\f\v]+'), 1), 0) end
$$;

create or replace function audit(p_action text, p_entity text, p_id text, p_details jsonb default null)
returns void language sql security definer set search_path = public as $$
  insert into audit_log(actor, action, entity, entity_id, details) values (auth.uid(), p_action, p_entity, p_id, p_details)
$$;

create or replace function queue_notification(p_kind text, p_entity uuid, p_to text, p_subject text, p_body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_to is null then return null; end if;
  insert into notifications(kind, entity_id, recipient, subject, body)
  values (p_kind, p_entity, p_to, p_subject, p_body)
  on conflict do nothing
  returning id into v_id;
  return v_id;
end $$;

create or replace function notify_role(p_role app_role, p_kind text, p_entity uuid, p_subject text, p_body text)
returns void language sql security definer set search_path = public as $$
  select queue_notification(p_kind, p_entity, p.email, p_subject, p_body)
  from user_roles r join profiles p on p.id = r.user_id
  where r.role = p_role and r.active
$$;

create or replace function fmt_et(t timestamptz) returns text language sql stable as $$
  select to_char(t at time zone 'America/New_York', 'FMMonth FMDD, YYYY "at" FMHH12:MI AM') || ' ET'
$$;

-- Which submission window is open right now ('regular', 'late' or null).
create or replace function current_window() returns text
language sql stable security definer set search_path = public as $$
  select case
    when now() >= s.call_opens and now() < s.deadline then 'regular'
    when s.late_enabled and now() >= s.late_opens and now() < s.late_closes then 'late'
  end from event_settings s where id = 1
$$;

-- Deadline that applies to an existing submission.
create or replace function applicable_deadline(s submissions) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when coalesce(s.submit_window, current_window()) = 'late' then e.late_closes else e.deadline end
  from event_settings e where e.id = 1
$$;

create or replace function open_clarification(p_sub uuid) returns clarifications
language sql stable security definer set search_path = public as $$
  select * from clarifications where submission_id = p_sub and responded_at is null and cancelled_at is null
  order by created_at desc limit 1
$$;

create or replace function has_sent_decision(p_sub uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from decisions where submission_id = p_sub and state = 'sent')
$$;

create or replace function is_editable(s submissions) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare c clarifications;
begin
  if s.status = 'withdrawn' or has_sent_decision(s.id) then return false; end if;
  if s.status = 'draft' then return current_window() is not null; end if;
  if now() < applicable_deadline(s) then return true; end if;
  c := open_clarification(s.id);
  return c.id is not null and c.allow_revision and now() < c.due_at;
end $$;

create or replace function author_status(s submissions) returns text
language sql stable security definer set search_path = public as $$
  select case
    when s.status = 'draft' then 'Draft'
    when s.status = 'withdrawn' then 'Withdrawn'
    when (open_clarification(s.id)).id is not null then 'Clarification Requested'
    when has_sent_decision(s.id) then 'Decision Available'
    when now() < applicable_deadline(s) then 'Submitted'
    else 'Under Review' end
$$;

-- ----------------------------- New-user trigger -----------------------------
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, email) values (new.id, lower(new.email)) on conflict (id) do nothing;
  insert into user_roles(user_id, role, track_id, granted_by)
    select new.id, i.role, i.track_id, i.invited_by from staff_invites i where i.email = lower(new.email)
    on conflict do nothing;
  delete from staff_invites where email = lower(new.email);
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- ----------------------------- Author functions -----------------------------
create or replace function clean_draft(d jsonb) returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'title', left(btrim(d->>'title'), 400),
    'authors', (select coalesce(jsonb_agg(jsonb_build_object(
                   'name', left(btrim(a->>'name'), 200),
                   'affiliation', left(btrim(a->>'affiliation'), 300),
                   'email', left(btrim(a->>'email'), 200))), '[]'::jsonb)
                from jsonb_array_elements(case when jsonb_typeof(d->'authors') = 'array' then d->'authors' else '[]'::jsonb end) with ordinality x(a, n) where n <= 20),
    'presenter_name', left(btrim(d->>'presenter_name'), 200),
    'presenter_email', left(btrim(d->>'presenter_email'), 200),
    'presenter_affiliation', left(btrim(d->>'presenter_affiliation'), 300),
    'student_status', d->>'student_status',
    'advisor', left(btrim(d->>'advisor'), 200),
    'advisor_email', left(btrim(d->>'advisor_email'), 200),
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

create or replace function save_draft(p_id uuid, p_data jsonb, p_client_token uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s submissions; v_draft jsonb := clean_draft(p_data);
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '28000'; end if;
  if p_id is null then
    select * into s from submissions where client_token = p_client_token and owner = auth.uid();
    if s.id is null then
      if current_window() is null then
        raise exception 'The submission window is closed.' using errcode = 'P0001';
      end if;
      insert into submissions(owner, client_token, draft, draft_updated_at, track_id)
      values (auth.uid(), p_client_token, v_draft, now(), (v_draft->>'track_id')::int)
      returning * into s;
      perform audit('draft_created', 'submission', s.id::text);
      return jsonb_build_object('ok', true, 'id', s.id, 'saved_at', s.draft_updated_at);
    end if;
    p_id := s.id;
  end if;
  select * into s from submissions where id = p_id for update;
  if s.id is null or s.owner <> auth.uid() then raise exception 'Not found' using errcode = '42501'; end if;
  if not is_editable(s) then
    raise exception 'This submission can no longer be edited.' using errcode = 'P0001';
  end if;
  update submissions set draft = v_draft, draft_updated_at = now(), updated_at = now() where id = s.id;
  return jsonb_build_object('ok', true, 'id', s.id, 'saved_at', now());
end $$;

create or replace function validate_draft(d jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e jsonb := '{}'::jsonb; lim int; wc int; a jsonb; i int := 0;
begin
  select word_limit into lim from event_settings where id = 1;
  if coalesce(d->>'title', '') = '' then e := e || '{"title":"Enter a title."}'; end if;
  if jsonb_array_length(coalesce(d->'authors', '[]')) = 0 then
    e := e || '{"authors":"Add at least one author."}';
  else
    for a in select * from jsonb_array_elements(d->'authors') loop
      i := i + 1;
      if coalesce(a->>'name', '') = '' or coalesce(a->>'affiliation', '') = '' then
        e := e || jsonb_build_object('authors', format('Author %s needs a name and affiliation.', i));
      end if;
    end loop;
  end if;
  if coalesce(d->>'presenter_name', '') = '' then e := e || '{"presenter_name":"Name the student who will present."}'; end if;
  if coalesce(d->>'presenter_email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then e := e || '{"presenter_email":"Enter a valid email for the presenting student."}'; end if;
  if coalesce(d->>'student_status', '') not in ('undergraduate','masters','doctoral') then e := e || '{"student_status":"Select the presenter''s student status."}'; end if;
  if coalesce(d->>'advisor', '') = '' then e := e || '{"advisor":"Enter the faculty advisor."}'; end if;
  if not exists (select 1 from tracks where id = (d->>'track_id')::int and active) then e := e || '{"track_id":"Choose a primary track."}'; end if;
  wc := word_count(d->>'abstract');
  if wc = 0 then e := e || '{"abstract":"Enter the abstract text."}';
  elsif wc > lim then e := e || jsonb_build_object('abstract', format('The abstract has %s words; the limit is %s.', wc, lim)); end if;
  if not coalesce((d->>'confirm_student')::boolean, false) then e := e || '{"confirm_student":"Confirm that the presenter is a student."}'; end if;
  if not coalesce((d->>'confirm_coauthors')::boolean, false) then e := e || '{"confirm_coauthors":"Confirm that all coauthors approved this submission."}'; end if;
  return e;
end $$;

-- Pick a reviewer for the submission's current track and create the assignment.
create or replace function route_submission(p_sub uuid, p_prefer uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare s submissions; v_rev uuid; v_id uuid; e event_settings;
begin
  select * into s from submissions where id = p_sub;
  select * into e from event_settings where id = 1;
  select p.user_id into v_rev
  from reviewer_pool p
  join user_roles r on r.user_id = p.user_id and r.role = 'reviewer' and r.active
  where p.track_id = s.track_id and p.active and p.user_id <> s.owner
    and not exists (select 1 from conflicts c where c.submission_id = p_sub and c.reviewer_id = p.user_id)
  order by (p.user_id = p_prefer) desc nulls last,
    (select count(*) from review_assignments a where a.reviewer_id = p.user_id and a.state = 'active'
       and not exists (select 1 from decisions d where d.assignment_id = a.id and d.state = 'sent')) asc,
    (select max(created_at) from review_assignments a where a.reviewer_id = p.user_id) asc nulls first,
    p.user_id
  limit 1;

  if v_rev is null then
    update submissions set review_state = 'queue' where id = p_sub;
    perform notify_role('admin', 'unassigned_alert', p_sub,
      format('[%s] No eligible reviewer for %s', e.short_name, s.ref),
      format('Submission %s is waiting in the track queue because no eligible reviewer is available. Open the staff workspace to assign it.', s.ref));
    perform audit('queued_unassigned', 'submission', p_sub::text);
    return null;
  end if;

  insert into review_assignments(submission_id, version, reviewer_id, assigned_by, due_date)
  values (p_sub, s.current_version, v_rev, case when auth.uid() = s.owner then null else auth.uid() end,
          case when s.submit_window = 'late' then e.late_review_due else e.review_due end)
  returning id into v_id;
  update submissions set review_state = 'assigned' where id = p_sub;
  perform queue_notification('review_assigned', v_id, (select email from profiles where id = v_rev),
    format('[%s] New abstract assigned: %s', e.short_name, s.ref),
    'A new abstract has been assigned to you for review. Sign in to the staff workspace to read it.');
  perform audit('assigned', 'submission', p_sub::text, jsonb_build_object('reviewer', v_rev, 'version', s.current_version));
  return v_id;
end $$;

-- Close the active assignment (if any) and invalidate its unsent decisions.
create or replace function end_assignment(p_sub uuid, p_state text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_prev uuid;
begin
  update review_assignments set state = p_state, ended_at = now()
  where submission_id = p_sub and state = 'active' returning reviewer_id into v_prev;
  update decisions set state = 'invalidated', updated_at = now()
  where submission_id = p_sub and state in ('draft','awaiting_ce','changes_requested','approved');
  return v_prev;
end $$;

create or replace function submit_submission(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s submissions; e event_settings; d jsonb; errs jsonb; last_v submission_versions;
        v_window text; v_prev uuid; v_ver int; v_email text := my_email(); c clarifications;
begin
  select * into s from submissions where id = p_id for update;
  if s.id is null or s.owner <> auth.uid() then raise exception 'Not found' using errcode = '42501'; end if;
  select * into e from event_settings where id = 1;
  d := s.draft;

  -- Idempotent retry: nothing changed since the last submitted version.
  if s.current_version > 0 then
    select * into last_v from submission_versions where submission_id = s.id and version = s.current_version;
    if last_v.content = d and s.status = 'submitted' then
      return jsonb_build_object('ok', true, 'ref', s.ref, 'version', s.current_version,
        'submitted_at', last_v.created_at, 'repeat', true);
    end if;
  end if;

  if not is_editable(s) then
    return jsonb_build_object('ok', false, 'errors', jsonb_build_object('form',
      case when s.status = 'withdrawn' then 'This submission was withdrawn.'
           else 'The submission window is closed.' end));
  end if;

  errs := validate_draft(d);
  if e.eligible_email_domains is not null and cardinality(e.eligible_email_domains) > 0
     and not exists (select 1 from unnest(e.eligible_email_domains) dom where lower(v_email) like '%' || lower(dom)) then
    errs := errs || jsonb_build_object('form', 'Your sign-in email is not from an eligible institution.');
  end if;
  if s.status = 'draft' and e.max_submissions_per_author is not null and
     (select count(*) from submissions where owner = auth.uid() and status = 'submitted') >= e.max_submissions_per_author then
    errs := errs || jsonb_build_object('form', format('Each author may submit at most %s abstracts.', e.max_submissions_per_author));
  end if;
  if errs <> '{}'::jsonb then return jsonb_build_object('ok', false, 'errors', errs); end if;

  v_window := coalesce(s.submit_window, current_window());
  v_ver := s.current_version + 1;
  insert into submission_versions(submission_id, version, content, title, track_id, word_count)
  values (s.id, v_ver, d, d->>'title', (d->>'track_id')::int, word_count(d->>'abstract'));

  update submissions set
    ref = coalesce(ref, 'MATC27-' || lpad(nextval('submission_ref_seq')::text, 4, '0')),
    status = 'submitted', submit_window = v_window, current_version = v_ver,
    track_id = (d->>'track_id')::int, submitted_at = coalesce(submitted_at, now()), updated_at = now()
  where id = s.id returning * into s;

  -- A clarification answered by revision is closed by the new version.
  c := open_clarification(s.id);
  if c.id is not null and c.allow_revision then
    update clarifications set responded_at = now(), response = coalesce(response, 'Revised abstract submitted as version ' || v_ver)
    where id = c.id;
  end if;

  -- New version supersedes any review on the old one; route by current track.
  v_prev := end_assignment(s.id, 'superseded');
  perform route_submission(s.id, v_prev);

  perform queue_notification('submission_received', s.id, v_email,
    format('[%s] Abstract received: %s', e.short_name, s.ref),
    format(E'We received version %s of your abstract "%s".\n\nReference: %s\nReceived: %s\n\nYou can follow its status in the student portal. Please keep this reference for your records.',
      v_ver, d->>'title', s.ref, fmt_et(now())));
  perform audit('submitted', 'submission', s.id::text, jsonb_build_object('version', v_ver, 'window', v_window));
  return jsonb_build_object('ok', true, 'ref', s.ref, 'version', v_ver, 'submitted_at', now());
end $$;

create or replace function withdraw_submission(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s submissions;
begin
  select * into s from submissions where id = p_id for update;
  if s.id is null or s.owner <> auth.uid() then raise exception 'Not found' using errcode = '42501'; end if;
  if s.status = 'withdrawn' then return jsonb_build_object('ok', true); end if;
  if has_sent_decision(s.id) then raise exception 'A decision has already been released.' using errcode = 'P0001'; end if;
  perform end_assignment(s.id, 'withdrawn');
  update submissions set status = 'withdrawn', withdrawn_at = now(), updated_at = now() where id = s.id;
  perform audit('withdrawn', 'submission', s.id::text);
  return jsonb_build_object('ok', true);
end $$;

create or replace function respond_clarification(p_id uuid, p_response text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c clarifications; s submissions;
begin
  select * into c from clarifications where id = p_id for update;
  select * into s from submissions where id = c.submission_id;
  if c.id is null or s.owner <> auth.uid() then raise exception 'Not found' using errcode = '42501'; end if;
  if c.responded_at is not null or c.cancelled_at is not null then raise exception 'This request is closed.' using errcode = 'P0001'; end if;
  if now() >= c.due_at then raise exception 'The response deadline has passed.' using errcode = 'P0001'; end if;
  if coalesce(btrim(p_response), '') = '' then raise exception 'Enter a response.' using errcode = 'P0001'; end if;
  update clarifications set response = left(p_response, 4000), responded_at = now() where id = c.id;
  perform audit('clarification_answered', 'submission', s.id::text);
  return jsonb_build_object('ok', true);
end $$;

create or replace function respond_to_decision(p_decision uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions; s submissions;
begin
  select * into d from decisions where id = p_decision for update;
  select * into s from submissions where id = d.submission_id;
  if d.id is null or s.owner <> auth.uid() or d.state <> 'sent' then raise exception 'Not found' using errcode = '42501'; end if;
  if d.outcome not in ('accepted_oral','accepted_poster') then raise exception 'No confirmation is needed for this decision.' using errcode = 'P0001'; end if;
  if d.response is not null then raise exception 'You have already responded.' using errcode = 'P0001'; end if;
  if d.confirm_deadline is not null and now() >= d.confirm_deadline then raise exception 'The confirmation deadline has passed.' using errcode = 'P0001'; end if;
  update decisions set response = case when p_accept then 'confirmed' else 'declined' end, responded_at = now() where id = d.id;
  perform audit(case when p_accept then 'presenter_confirmed' else 'presenter_declined' end, 'submission', s.id::text);
  return jsonb_build_object('ok', true);
end $$;

-- Author dashboard and detail (only the owner's data; never reviewer notes).
create or replace function my_submissions()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'updated_at' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', s.id, 'ref', s.ref, 'title', coalesce(nullif(s.draft->>'title', ''), '(untitled draft)'),
      'version', s.current_version, 'updated_at', s.updated_at, 'submitted_at', s.submitted_at,
      'status', author_status(s), 'editable', is_editable(s),
      'unsubmitted_changes', s.current_version > 0 and s.draft <> (select content from submission_versions v where v.submission_id = s.id and v.version = s.current_version),
      'deadline', applicable_deadline(s)) x
    from submissions s where s.owner = auth.uid()
  ) t
$$;

create or replace function my_submission(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s submissions; r jsonb;
begin
  select * into s from submissions where id = p_id;
  if s.id is null or s.owner <> auth.uid() then raise exception 'Not found' using errcode = '42501'; end if;
  select jsonb_build_object(
    'id', s.id, 'ref', s.ref, 'status', author_status(s), 'editable', is_editable(s),
    'draft', s.draft, 'draft_updated_at', s.draft_updated_at, 'version', s.current_version,
    'submitted_at', s.submitted_at, 'updated_at', s.updated_at, 'deadline', applicable_deadline(s),
    'withdrawable', s.status <> 'withdrawn' and not has_sent_decision(s.id),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('version', v.version, 'created_at', v.created_at, 'title', v.title, 'word_count', v.word_count, 'content', v.content) order by v.version desc), '[]') from submission_versions v where v.submission_id = s.id),
    'clarifications', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'message', c.message, 'due_at', c.due_at, 'allow_revision', c.allow_revision, 'response', c.response, 'responded_at', c.responded_at, 'created_at', c.created_at) order by c.created_at desc), '[]') from clarifications c where c.submission_id = s.id and c.cancelled_at is null),
    'decision', (select jsonb_build_object('id', d.id, 'outcome', d.outcome, 'message', d.author_message, 'sent_at', d.sent_at, 'confirm_deadline', d.confirm_deadline, 'response', d.response, 'responded_at', d.responded_at, 'kind', d.kind)
                 from decisions d where d.submission_id = s.id and d.state = 'sent' order by d.sent_at desc limit 1)
  ) into r;
  return r;
end $$;

-- ----------------------------- Reviewer functions -----------------------------
create or replace function packet(p_sub uuid, p_version int, p_blind boolean) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when p_blind then
    v.content - 'authors' - 'presenter_name' - 'presenter_email' - 'presenter_affiliation' - 'advisor' - 'advisor_email' - 'attachment_path' - 'attachment_name' - 'confirm_student' - 'confirm_coauthors'
  else v.content - 'confirm_student' - 'confirm_coauthors' end
  || jsonb_build_object('ref', s.ref, 'version', v.version, 'word_count', v.word_count, 'submitted_at', v.created_at,
                        'track_name', (select name from tracks where id = v.track_id))
  from submission_versions v join submissions s on s.id = v.submission_id
  where v.submission_id = p_sub and v.version = p_version
$$;

create or replace function reviewer_queue()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'assignment_id', a.id, 'submission_id', a.submission_id, 'ref', s.ref, 'version', a.version,
    'due_date', a.due_date, 'assigned_at', a.created_at,
    'packet', packet(a.submission_id, a.version, (select blind_review from event_settings where id = 1)),
    'review', (select to_jsonb(r) - 'assignment_id' from reviews r where r.assignment_id = a.id),
    'decision', (select jsonb_build_object('id', d.id, 'state', d.state, 'outcome', d.outcome, 'author_message', d.author_message,
                  'decline_rationale', d.decline_rationale, 'ce_comment', d.ce_comment, 'kind', d.kind, 'revision', d.revision,
                  'approved_revision', d.approved_revision, 'sent_at', d.sent_at, 'confirm_deadline', d.confirm_deadline)
                 from decisions d where d.assignment_id = a.id and d.state <> 'invalidated' order by d.created_at desc limit 1),
    'screening', s.screening,
    'clarification', (select to_jsonb(c) from clarifications c where c.submission_id = s.id and c.cancelled_at is null order by created_at desc limit 1)
  ) order by a.due_date, a.created_at), '[]')
  from review_assignments a join submissions s on s.id = a.submission_id
  where a.reviewer_id = auth.uid() and a.state = 'active' and has_role('reviewer')
$$;

create or replace function my_assignment(p_assignment uuid) returns review_assignments
language plpgsql stable security definer set search_path = public as $$
declare a review_assignments;
begin
  select * into a from review_assignments where id = p_assignment;
  if a.id is null or a.reviewer_id <> auth.uid() or a.state <> 'active' or not has_role('reviewer') then
    raise exception 'This assignment is not active for you.' using errcode = '42501';
  end if;
  return a;
end $$;

create or replace function declare_conflict(p_assignment uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment);
begin
  insert into conflicts(submission_id, reviewer_id, note) values (a.submission_id, auth.uid(), left(p_note, 1000))
  on conflict do nothing;
  perform end_assignment(a.submission_id, 'conflict');
  perform route_submission(a.submission_id);
  perform audit('conflict_declared', 'submission', a.submission_id::text);
  return jsonb_build_object('ok', true);
end $$;

create or replace function save_review(p_assignment uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment); d decisions; changed boolean;
begin
  insert into reviews(assignment_id, relevance, objective, method, findings, clarity, confidential_notes, updated_at)
  values (a.id, (p->>'relevance')::int, (p->>'objective')::int, (p->>'method')::int, (p->>'findings')::int, (p->>'clarity')::int, left(p->>'confidential_notes', 6000), now())
  on conflict (assignment_id) do update set relevance = excluded.relevance, objective = excluded.objective, method = excluded.method,
    findings = excluded.findings, clarity = excluded.clarity, confidential_notes = excluded.confidential_notes, updated_at = now();

  select * into d from decisions where assignment_id = a.id and state in ('draft','awaiting_ce','changes_requested','approved') for update;
  if d.id is null then
    if has_sent_decision(a.submission_id) then
      return jsonb_build_object('ok', true, 'note', 'Scores saved. The decision was already sent.');
    end if;
    insert into decisions(submission_id, assignment_id, version, outcome, author_message, decline_rationale)
    values (a.submission_id, a.id, a.version, nullif(p->>'outcome', ''), left(p->>'author_message', 6000), left(p->>'decline_rationale', 4000));
  else
    if d.state = 'awaiting_ce' then
      raise exception 'This recommendation is with the Chief Editor. Wait for approval or a request for changes.' using errcode = 'P0001';
    end if;
    changed := d.outcome is distinct from nullif(p->>'outcome', '') or d.author_message is distinct from left(p->>'author_message', 6000)
               or d.decline_rationale is distinct from left(p->>'decline_rationale', 4000);
    update decisions set outcome = nullif(p->>'outcome', ''), author_message = left(p->>'author_message', 6000),
      decline_rationale = left(p->>'decline_rationale', 4000), updated_at = now(),
      state = case when d.state = 'approved' and changed then 'draft' else d.state end
    where id = d.id;
    if d.state = 'approved' and changed then
      update submissions set review_state = 'assigned' where id = a.submission_id;
      perform audit('approval_invalidated', 'decision', d.id::text);
    end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function submit_recommendation(p_assignment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a review_assignments := my_assignment(p_assignment); r reviews; d decisions; s submissions; errs jsonb := '{}';
begin
  select * into r from reviews where assignment_id = a.id;
  select * into d from decisions where assignment_id = a.id and state in ('draft','changes_requested') for update;
  select * into s from submissions where id = a.submission_id;
  if d.id is null then raise exception 'Save a recommendation first.' using errcode = 'P0001'; end if;
  if a.version <> s.current_version then raise exception 'The abstract changed; this assignment is out of date.' using errcode = 'P0001'; end if;
  if r.relevance is null or r.objective is null or r.method is null or r.findings is null or r.clarity is null then
    errs := errs || '{"scores":"Score all five criteria from 1 to 5."}'; end if;
  if d.outcome is null then errs := errs || '{"outcome":"Choose a proposed outcome."}'; end if;
  if coalesce(btrim(d.author_message), '') = '' then errs := errs || '{"author_message":"Write the message to the author."}'; end if;
  if d.outcome = 'declined' and coalesce(btrim(d.decline_rationale), '') = '' then
    errs := errs || '{"decline_rationale":"A proposed decline needs a written rationale."}'; end if;
  if errs <> '{}' then return jsonb_build_object('ok', false, 'errors', errs); end if;
  update decisions set state = 'awaiting_ce', revision = revision + 1, updated_at = now() where id = d.id;
  update submissions set review_state = 'awaiting_ce' where id = a.submission_id;
  perform notify_role('chief_editor', 'awaiting_ce', d.id, format('[MATC 2027] Recommendation ready: %s', s.ref),
    'A reviewer submitted a proposed decision for your approval. Sign in to the staff workspace to read it.');
  perform audit('recommendation_submitted', 'decision', d.id::text, jsonb_build_object('outcome', d.outcome));
  return jsonb_build_object('ok', true);
end $$;

create or replace function send_decision(p_decision uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions; a review_assignments; s submissions; e event_settings; v_to text; v_label text; v_body text;
begin
  select * into d from decisions where id = p_decision for update;
  if d.id is null then raise exception 'Not found' using errcode = '42501'; end if;
  a := my_assignment(d.assignment_id);
  select * into s from submissions where id = d.submission_id;
  select * into e from event_settings where id = 1;
  if d.state = 'sent' then return jsonb_build_object('ok', true, 'repeat', true); end if;
  if d.state <> 'approved' or d.approved_revision is distinct from d.revision then
    raise exception 'This decision is not approved in its current form.' using errcode = 'P0001'; end if;
  if d.version <> s.current_version or a.version <> s.current_version then
    raise exception 'The abstract changed after approval.' using errcode = 'P0001'; end if;
  if s.status <> 'submitted' then raise exception 'This submission is no longer active.' using errcode = 'P0001'; end if;
  if e.decisions_release_at is not null and now() < e.decisions_release_at and d.kind = 'initial' then
    raise exception 'Decisions can be sent from %.', fmt_et(e.decisions_release_at) using errcode = 'P0001'; end if;

  update decisions set state = 'sent', sent_by = auth.uid(), sent_at = now(), updated_at = now(),
    confirm_deadline = case when outcome in ('accepted_oral','accepted_poster') then coalesce(confirm_deadline, e.confirm_deadline) end
  where id = d.id returning * into d;
  update submissions set review_state = 'sent', updated_at = now() where id = s.id;

  v_label := case d.outcome when 'accepted_oral' then 'Accepted: oral presentation' when 'accepted_poster' then 'Accepted: poster presentation'
                            when 'waitlisted' then 'Waitlisted' else 'Not accepted' end;
  select email into v_to from profiles where id = s.owner;
  v_body := format(E'A decision is available for your abstract %s.\n\nOutcome: %s\n\n%s', s.ref, v_label, d.author_message);
  if d.outcome in ('accepted_oral','accepted_poster') then
    v_body := v_body || format(E'\n\nPlease confirm or decline your presentation in the student portal by %s.%s%s',
      fmt_et(d.confirm_deadline - interval '1 minute'),
      case when e.registration_url is not null then E'\nRegistration: ' || e.registration_url else '' end,
      E'\nPresenter materials instructions are on the Presenter Information page.');
  end if;
  perform queue_notification('decision_released', d.id, v_to, format('[%s] Decision for %s', e.short_name, s.ref), v_body);
  perform audit('decision_sent', 'decision', d.id::text, jsonb_build_object('outcome', d.outcome, 'revision', d.revision));
  return jsonb_build_object('ok', true);
end $$;

-- ----------------------------- Chief Editor -----------------------------
create or replace function ce_queue()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'decision_id', d.id, 'ref', s.ref, 'state', d.state, 'outcome', d.outcome, 'author_message', d.author_message,
    'decline_rationale', d.decline_rationale, 'revision', d.revision, 'kind', d.kind, 'ce_comment', d.ce_comment,
    'confirm_deadline', d.confirm_deadline, 'updated_at', d.updated_at, 'own_assignment', a.reviewer_id = auth.uid(),
    'reviewer', (select coalesce(display_name, email) from profiles where id = a.reviewer_id),
    'packet', packet(s.id, d.version, false),
    'review', (select to_jsonb(r) - 'assignment_id' from reviews r where r.assignment_id = a.id),
    'screening', s.screening
  ) order by d.state <> 'awaiting_ce', d.updated_at), '[]')
  from decisions d join review_assignments a on a.id = d.assignment_id join submissions s on s.id = d.submission_id
  where has_role('chief_editor') and d.state in ('awaiting_ce','changes_requested','approved')
$$;

create or replace function ce_decide(p_decision uuid, p_approve boolean, p_comment text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d decisions; a review_assignments; s submissions;
begin
  if not has_role('chief_editor') then raise exception 'Chief Editor role required' using errcode = '42501'; end if;
  select * into d from decisions where id = p_decision for update;
  select * into a from review_assignments where id = d.assignment_id;
  select * into s from submissions where id = d.submission_id;
  if d.state <> 'awaiting_ce' then raise exception 'This recommendation is not awaiting approval.' using errcode = 'P0001'; end if;
  if a.reviewer_id = auth.uid() then raise exception 'The Chief Editor and reviewer must be different people.' using errcode = 'P0001'; end if;
  if not p_approve and coalesce(btrim(p_comment), '') = '' then raise exception 'Describe the changes required.' using errcode = 'P0001'; end if;
  update decisions set state = case when p_approve then 'approved' else 'changes_requested' end,
    approved_revision = case when p_approve then revision end,
    ce_comment = left(p_comment, 4000), ce_id = auth.uid(), ce_at = now(), updated_at = now()
  where id = d.id;
  update submissions set review_state = case when p_approve then 'approved' else 'changes_requested' end where id = s.id;
  perform queue_notification(case when p_approve then 'ce_approved' else 'ce_returned' end, d.id,
    (select email from profiles where id = a.reviewer_id),
    format('[MATC 2027] %s: %s', case when p_approve then 'Approved to send' else 'Changes requested' end, s.ref),
    case when p_approve then 'The Chief Editor approved your recommendation. Sign in to preview and send the decision.'
         else 'The Chief Editor returned your recommendation with requested changes. Sign in to read the comment.' end);
  perform audit(case when p_approve then 'ce_approved' else 'ce_returned' end, 'decision', d.id::text);
  return jsonb_build_object('ok', true);
end $$;

-- ----------------------------- Administration -----------------------------
create or replace function require_admin() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Administrator access (with MFA) required' using errcode = '42501'; end if;
end $$;

create or replace function admin_submissions()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare chair_tracks int[];
begin
  if not is_admin() then
    select array_agg(track_id) into chair_tracks from user_roles where user_id = auth.uid() and role = 'track_chair' and active;
    if chair_tracks is null then raise exception 'Not permitted' using errcode = '42501'; end if;
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'ref', s.ref, 'title', coalesce(v.title, s.draft->>'title'), 'status', s.status, 'author_status', author_status(s),
    'review_state', s.review_state, 'track_id', s.track_id, 'version', s.current_version, 'submitted_at', s.submitted_at,
    'updated_at', s.updated_at, 'window', s.submit_window, 'owner_email', (select email from profiles where id = s.owner),
    'presenter', v.content->>'presenter_name', 'student_status', v.content->>'student_status',
    'reviewer_id', a.reviewer_id, 'reviewer', (select coalesce(display_name, email) from profiles where id = a.reviewer_id),
    'due_date', a.due_date, 'screening', s.screening,
    'review_done', exists (select 1 from decisions d where d.assignment_id = a.id and d.state in ('awaiting_ce','approved','sent')),
    'decision', (select jsonb_build_object('id', d.id, 'outcome', d.outcome, 'state', d.state, 'sent_at', d.sent_at, 'response', d.response, 'confirm_deadline', d.confirm_deadline, 'kind', d.kind)
                 from decisions d where d.submission_id = s.id and d.state <> 'invalidated' order by d.created_at desc limit 1),
    'clarification', (select jsonb_build_object('due_at', c.due_at, 'responded_at', c.responded_at) from clarifications c where c.submission_id = s.id and c.cancelled_at is null order by c.created_at desc limit 1)
  ) order by s.ref nulls last), '[]')
  from submissions s
  left join submission_versions v on v.submission_id = s.id and v.version = s.current_version
  left join review_assignments a on a.submission_id = s.id and a.state = 'active'
  where s.status <> 'draft' and (chair_tracks is null or s.track_id = any(chair_tracks)));
end $$;

-- Full text for downloads/exports. Logged on the server.
create or replace function staff_packets(p_ids uuid[], p_purpose text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  perform require_admin();
  select coalesce(jsonb_agg(packet(s.id, s.current_version, false) || jsonb_build_object('id', s.id, 'status', s.status)), '[]')
  into r from submissions s where s.id = any(p_ids) and s.current_version > 0;
  perform audit('download', 'submission', null, jsonb_build_object('purpose', left(p_purpose, 40), 'count', cardinality(p_ids), 'ids', p_ids));
  return r;
end $$;

create or replace function admin_assign(p_sub uuid, p_reviewer uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s submissions; e event_settings; v_id uuid;
begin
  select * into s from submissions where id = p_sub for update;
  if not (is_admin() or exists (select 1 from user_roles where user_id = auth.uid() and role = 'track_chair' and active and track_id = s.track_id)) then
    raise exception 'Not permitted' using errcode = '42501'; end if;
  if s.status <> 'submitted' then raise exception 'Only submitted abstracts can be assigned.' using errcode = 'P0001'; end if;
  if has_sent_decision(s.id) then raise exception 'A decision was already sent. Open a correction instead.' using errcode = 'P0001'; end if;
  if not exists (select 1 from user_roles where user_id = p_reviewer and role = 'reviewer' and active) then
    raise exception 'That person is not an active reviewer.' using errcode = 'P0001'; end if;
  if p_reviewer = s.owner or exists (select 1 from conflicts where submission_id = p_sub and reviewer_id = p_reviewer) then
    raise exception 'That reviewer has a conflict with this abstract.' using errcode = 'P0001'; end if;
  select * into e from event_settings where id = 1;
  perform end_assignment(p_sub, 'reassigned');
  insert into review_assignments(submission_id, version, reviewer_id, assigned_by, due_date)
  values (p_sub, s.current_version, p_reviewer, auth.uid(), case when s.submit_window = 'late' then e.late_review_due else e.review_due end)
  returning id into v_id;
  update submissions set review_state = 'assigned' where id = p_sub;
  perform queue_notification('review_assigned', v_id, (select email from profiles where id = p_reviewer),
    format('[%s] Abstract assigned: %s', e.short_name, s.ref), 'An abstract has been assigned to you. Sign in to the staff workspace to review it.');
  perform audit('reassigned', 'submission', p_sub::text, jsonb_build_object('reviewer', p_reviewer));
  return jsonb_build_object('ok', true);
end $$;

create or replace function record_screening(p_sub uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not (is_admin() or has_role('chief_editor')) then raise exception 'Not permitted' using errcode = '42501'; end if;
  update submissions set screening = jsonb_build_object(
    'eligible', (p->>'eligible')::boolean, 'in_scope', (p->>'in_scope')::boolean, 'duplicate', (p->>'duplicate')::boolean,
    'outcome', case when p->>'outcome' in ('clear','flagged') then p->>'outcome' else 'flagged' end,
    'reason', left(p->>'reason', 2000), 'by', auth.uid(), 'at', now())
  where id = p_sub;
  perform audit('screened', 'submission', p_sub::text, p);
  return jsonb_build_object('ok', true);
end $$;

create or replace function request_clarification(p_sub uuid, p_message text, p_due timestamptz, p_allow_revision boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s submissions;
begin
  select * into s from submissions where id = p_sub;
  if not (is_admin() or has_role('chief_editor') or exists (select 1 from review_assignments where submission_id = p_sub and state = 'active' and reviewer_id = auth.uid())) then
    raise exception 'Not permitted' using errcode = '42501'; end if;
  if s.status <> 'submitted' then raise exception 'Submission is not active.' using errcode = 'P0001'; end if;
  if coalesce(btrim(p_message), '') = '' or p_due <= now() then raise exception 'Enter a message and a future deadline.' using errcode = 'P0001'; end if;
  update clarifications set cancelled_at = now() where submission_id = p_sub and responded_at is null and cancelled_at is null;
  insert into clarifications(submission_id, message, due_at, allow_revision, requested_by)
  values (p_sub, left(p_message, 4000), p_due, p_allow_revision, auth.uid());
  perform queue_notification('clarification_requested', p_sub, (select email from profiles where id = s.owner),
    format('[MATC 2027] Clarification requested for %s', s.ref),
    format(E'The review committee has a question about your abstract %s. Please sign in to the student portal to read it and respond by %s.', s.ref, fmt_et(p_due)));
  perform audit('clarification_requested', 'submission', p_sub::text);
  return jsonb_build_object('ok', true);
end $$;

-- Waitlist promotion or correction: a new decision through the same approval path.
create or replace function admin_new_decision(p_sub uuid, p_kind text, p_outcome text, p_deadline timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s submissions; a review_assignments; last_d decisions;
begin
  perform require_admin();
  if p_kind not in ('promotion','correction') then raise exception 'Invalid kind'; end if;
  select * into s from submissions where id = p_sub for update;
  select * into a from review_assignments where submission_id = p_sub and state = 'active';
  if a.id is null then raise exception 'No active reviewer. Assign one first.' using errcode = 'P0001'; end if;
  select * into last_d from decisions where submission_id = p_sub and state = 'sent' order by sent_at desc limit 1;
  if last_d.id is null then raise exception 'No released decision to follow up.' using errcode = 'P0001'; end if;
  if p_kind = 'promotion' and last_d.outcome <> 'waitlisted' then raise exception 'Only waitlisted abstracts can be promoted.' using errcode = 'P0001'; end if;
  insert into decisions(submission_id, assignment_id, version, kind, outcome, author_message, confirm_deadline)
  values (p_sub, a.id, s.current_version, p_kind, coalesce(p_outcome, last_d.outcome),
          case when p_kind = 'correction' then last_d.author_message end, p_deadline);
  update submissions set review_state = 'assigned' where id = p_sub;
  perform queue_notification('decision_followup', a.id, (select email from profiles where id = a.reviewer_id),
    format('[MATC 2027] %s for %s', initcap(p_kind), s.ref),
    'An administrator opened a new decision for an abstract you reviewed. Sign in to prepare it for Chief Editor approval.');
  perform audit('decision_' || p_kind, 'submission', p_sub::text, jsonb_build_object('outcome', p_outcome));
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_staff()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (is_admin() or has_role('track_chair')) then raise exception 'Not permitted' using errcode = '42501'; end if;
  return jsonb_build_object(
    'users', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'email', p.email, 'name', p.display_name,
       'roles', (select jsonb_agg(jsonb_build_object('role', r.role, 'track_id', r.track_id, 'active', r.active)) from user_roles r where r.user_id = p.id),
       'pools', (select jsonb_agg(rp.track_id) from reviewer_pool rp where rp.user_id = p.id and rp.active),
       'open', (select count(*) from review_assignments a where a.reviewer_id = p.id and a.state = 'active'))), '[]')
       from profiles p where exists (select 1 from user_roles r where r.user_id = p.id)),
    'invites', (select coalesce(jsonb_agg(to_jsonb(i)), '[]') from staff_invites i));
end $$;

create or replace function admin_set_role(p_email text, p_role app_role, p_track int, p_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid;
begin
  perform require_admin();
  select id into v_uid from profiles where email = lower(btrim(p_email));
  if v_uid is null then
    if p_active then
      insert into staff_invites(email, role, track_id, invited_by) values (lower(btrim(p_email)), p_role, p_track, auth.uid())
      on conflict (email, role) do update set track_id = excluded.track_id;
    else
      delete from staff_invites where email = lower(btrim(p_email)) and role = p_role;
    end if;
  else
    if v_uid = auth.uid() and p_role = 'admin' and not p_active then raise exception 'You cannot remove your own admin role.'; end if;
    insert into user_roles(user_id, role, track_id, active, granted_by) values (v_uid, p_role, p_track, p_active, auth.uid())
    on conflict (user_id, role) do update set active = excluded.active, track_id = excluded.track_id, granted_by = auth.uid(), granted_at = now();
  end if;
  perform audit('role_' || case when p_active then 'granted' else 'revoked' end, 'user', lower(p_email), jsonb_build_object('role', p_role, 'track', p_track));
  return jsonb_build_object('ok', true, 'pending', v_uid is null);
end $$;

create or replace function admin_set_pool(p_user uuid, p_tracks int[])
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update reviewer_pool set active = false where user_id = p_user and not (track_id = any(p_tracks));
  insert into reviewer_pool(track_id, user_id, active) select t, p_user, true from unnest(p_tracks) t
  on conflict (track_id, user_id) do update set active = true;
  perform audit('pool_updated', 'user', p_user::text, jsonb_build_object('tracks', p_tracks));
  return jsonb_build_object('ok', true);
end $$;

create or replace function set_display_name(p_name text) returns void
language sql security definer set search_path = public as $$
  update profiles set display_name = left(btrim(p_name), 120) where id = auth.uid()
$$;

create or replace function my_roles() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'roles', coalesce((select jsonb_agg(jsonb_build_object('role', role, 'track_id', track_id)) from user_roles where user_id = auth.uid() and active), '[]'),
    'admin_ok', is_admin(),
    'mfa_required', (select require_admin_mfa from event_settings where id = 1),
    'name', (select display_name from profiles where id = auth.uid()))
$$;

-- Requeue routing for abstracts waiting in the track queue (e.g. after adding reviewers).
create or replace function admin_route_queue() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  perform require_admin();
  for r in select id from submissions where status = 'submitted' and review_state = 'queue' loop
    if route_submission(r.id) is not null then n := n + 1; end if;
  end loop;
  return jsonb_build_object('ok', true, 'assigned', n);
end $$;

-- ----------------------------- Public views -----------------------------
create or replace view public_content as
  select key, title, body_published as body, published_at from content_blocks where body_published is not null;

create or replace view public_settings as
  select name, short_name, tagline, venue, venue_detail, day1, day2, call_opens, deadline, late_enabled, late_opens, late_closes,
         decisions_release_at, confirm_deadline, word_limit, registration_url, materials_url, mailbox, accessibility_contact,
         topics_pdf_url, now() as server_now
  from event_settings where id = 1;

-- ----------------------------- Row-level security -----------------------------
alter table profiles enable row level security;
alter table user_roles enable row level security;
alter table staff_invites enable row level security;
alter table event_settings enable row level security;
alter table tracks enable row level security;
alter table milestones enable row level security;
alter table content_blocks enable row level security;
alter table speakers enable row level security;
alter table sessions enable row level security;
alter table submissions enable row level security;
alter table submission_versions enable row level security;
alter table reviewer_pool enable row level security;
alter table conflicts enable row level security;
alter table review_assignments enable row level security;
alter table reviews enable row level security;
alter table decisions enable row level security;
alter table clarifications enable row level security;
alter table notifications enable row level security;
alter table audit_log enable row level security;

-- Public, published content
drop policy if exists tracks_read on tracks;
create policy tracks_read on tracks for select using (active or can_edit_content());
drop policy if exists tracks_write on tracks;
create policy tracks_write on tracks for all using (can_edit_content()) with check (can_edit_content());

drop policy if exists milestones_read on milestones;
create policy milestones_read on milestones for select using (published or can_edit_content());
drop policy if exists milestones_write on milestones;
create policy milestones_write on milestones for all using (can_edit_content()) with check (can_edit_content());

drop policy if exists speakers_read on speakers;
create policy speakers_read on speakers for select using (published or can_edit_content());
drop policy if exists speakers_write on speakers;
create policy speakers_write on speakers for all using (can_edit_content()) with check (can_edit_content());

drop policy if exists sessions_read on sessions;
create policy sessions_read on sessions for select using (published or can_edit_content());
drop policy if exists sessions_write on sessions;
create policy sessions_write on sessions for all using (can_edit_content()) with check (can_edit_content());

drop policy if exists content_staff on content_blocks;
create policy content_staff on content_blocks for all using (can_edit_content()) with check (can_edit_content());

drop policy if exists settings_staff on event_settings;
create policy settings_staff on event_settings for all using (can_edit_content()) with check (can_edit_content());

-- Private records: owners use the functions above; admins may read directly.
drop policy if exists profiles_self on profiles;
create policy profiles_self on profiles for select using (id = auth.uid() or is_admin());
drop policy if exists roles_self on user_roles;
create policy roles_self on user_roles for select using (user_id = auth.uid() or is_admin());
drop policy if exists notifications_admin on notifications;
create policy notifications_admin on notifications for select using (is_admin());
drop policy if exists audit_admin on audit_log;
create policy audit_admin on audit_log for select using (is_admin());
-- submissions, versions, assignments, reviews, decisions, clarifications,
-- conflicts, pool, invites: no policies => no direct access; functions only.

grant select on public_content, public_settings to anon, authenticated;
grant select on tracks, milestones, speakers, sessions to anon, authenticated;
grant insert, update, delete on tracks, milestones, speakers, sessions, content_blocks, event_settings to authenticated;
grant select on content_blocks, event_settings to authenticated;
grant usage on sequence milestones_id_seq, speakers_id_seq, sessions_id_seq to authenticated;

-- Lock down function execution: revoke the default PUBLIC grant, then open
-- only the entry points browsers should call.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  save_draft(uuid, jsonb, uuid), submit_submission(uuid), withdraw_submission(uuid),
  respond_clarification(uuid, text), respond_to_decision(uuid, boolean),
  my_submissions(), my_submission(uuid), reviewer_queue(), declare_conflict(uuid, text),
  save_review(uuid, jsonb), submit_recommendation(uuid), send_decision(uuid),
  ce_queue(), ce_decide(uuid, boolean, text), admin_submissions(), staff_packets(uuid[], text),
  admin_assign(uuid, uuid), record_screening(uuid, jsonb), request_clarification(uuid, text, timestamptz, boolean),
  admin_new_decision(uuid, text, text, timestamptz), admin_staff(), admin_set_role(text, app_role, int, boolean),
  admin_set_pool(uuid, int[]), set_display_name(text), my_roles(), admin_route_queue(), word_count(text),
  can_edit_content(), is_admin(), has_role(app_role), is_staff()
to authenticated;
-- RLS policies call these, so anonymous visitors need them (they return false).
grant execute on function word_count(text), can_edit_content(), is_admin(), has_role(app_role) to anon;
