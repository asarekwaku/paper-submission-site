-- Organizers choose whether decision emails to authors include the reviewer's
-- feedback (Website content > Emails, checkbox at the top). When it is off,
-- {feedback} keeps only a note the Chief Editor chose to share with the author.
-- The live database has had this since 2026-12-12, so this does nothing there.
alter table event_settings add column if not exists decision_feedback boolean not null default true;

do $$
declare f text; g text;
begin
  f := pg_get_functiondef('queue_notification(text,uuid,text,text,text)'::regprocedure);
  if position('e.decision_feedback' in f) > 0 then return; end if;
  g := replace(f,
    $x$'feedback', case when coalesce(btrim(d.author_message), '') <> '' then E'Reviewer feedback:\n' || d.author_message else '' end,$x$,
    $x$'feedback', case when coalesce(e.decision_feedback, true)
          then case when coalesce(btrim(d.author_message), '') <> '' then E'Reviewer feedback:\n' || d.author_message else '' end
          when coalesce(btrim(d.ce_author_note), '') <> '' then E'Note from the Chief Editor:\n' || d.ce_author_note else '' end,$x$);
  if g = f then raise exception 'queue_notification: feedback line not found'; end if;
  execute g;
end $$;
