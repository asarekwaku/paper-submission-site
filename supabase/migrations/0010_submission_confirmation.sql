-- Confirmation email sent automatically when an abstract is first submitted
-- (approved wording). Revisions get a short "revised abstract received" note.
-- {contact email} comes from event_settings.mailbox; when it is empty the line
-- just says "reply to this email". Safe to run more than once.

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

  if v_ver = 1 then
    perform queue_notification('submission_received', s.id, v_email,
      format('%s abstract confirmation (ID %s)', e.short_name, s.ref),
      format(E'Dear %s,\n\nThank you for submitting your abstract, \u201c%s\u201d, to the %s (%s, College Park). Your submission ID is %s.\n\n'
             'Your abstract will now be assigned to a reviewer in the %s track. You can follow its status at any time in the Student Portal. '
             'Decisions will be released on or after %s, and we\u2019ll email you as soon as yours is ready.\n\n'
             'If you have questions, reply to this email%s.\n\nBest regards,\n%s Organizing Committee',
        coalesce(nullif(btrim(d->>'presenter_name'), ''), (select nullif(btrim(display_name), '') from profiles where id = auth.uid()), 'author'),
        d->>'title', e.name,
        case when to_char(e.day1, 'MM') = to_char(e.day2, 'MM')
             then to_char(e.day1, 'FMMonth FMDD') || '–' || to_char(e.day2, 'FMDD, YYYY')
             else to_char(e.day1, 'FMMonth FMDD') || ' – ' || to_char(e.day2, 'FMMonth FMDD, YYYY') end,
        s.ref,
        coalesce((select name from tracks where id = s.track_id), 'selected'),
        coalesce(to_char(e.decisions_release_at at time zone 'America/New_York', 'FMMonth FMDD, YYYY'), 'the decision date'),
        case when nullif(btrim(e.mailbox), '') is not null then ' or contact ' || btrim(e.mailbox) else '' end,
        e.short_name));
  else
    perform queue_notification('submission_received', s.id, v_email,
      format('[%s] Revised abstract received: %s', e.short_name, s.ref),
      format(E'We received version %s of your abstract "%s".\n\nSubmission ID: %s\nReceived: %s\n\nYou can follow its status in the Student Portal.',
        v_ver, d->>'title', s.ref, fmt_et(now())));
  end if;
  perform audit('submitted', 'submission', s.id::text, jsonb_build_object('version', v_ver, 'window', v_window));
  return jsonb_build_object('ok', true, 'ref', s.ref, 'version', v_ver, 'submitted_at', now());
end $$;
