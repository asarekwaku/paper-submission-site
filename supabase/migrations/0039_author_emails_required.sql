-- 0039: every author needs a valid email, so the organizers' Authors Database holds co-authors' contact details too.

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
      elsif coalesce(a->>'email', '') !~ email_re then
        e := e || jsonb_build_object('authors', format('Author %s needs a valid email.', i));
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
  if not exists (select 1 from tracks where id = (d->>'track_id')::int and active) then e := e || '{"track_id":"Choose a primary track."}'; end if;
  wc := word_count(d->>'abstract');
  if wc = 0 then e := e || '{"abstract":"Enter the abstract text."}';
  elsif wc > lim then e := e || jsonb_build_object('abstract', format('The abstract has %s words; the limit is %s.', wc, lim)); end if;
  if not coalesce((d->>'confirm_student')::boolean, false) then e := e || '{"confirm_student":"Confirm that the presenters are students."}'; end if;
  if not coalesce((d->>'confirm_coauthors')::boolean, false) then e := e || '{"confirm_coauthors":"Confirm that all coauthors approved this submission."}'; end if;
  return e;
end $$;
