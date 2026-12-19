-- Every email carries a log-in link that opens the right page: authors get the
-- author portal, staff get the workspace tab the email is about.
-- Added to both the live text and the default text, before the sign-off if there is one.
-- Templates that already hold a portal or workspace link are left alone.
create function pg_temp.add_email_link(p_body text, p_line text) returns text language sql as $$
  select case when position(E'\n\nBest regards' in b) > 0
    then overlay(b placing E'\n\n' || p_line from position(E'\n\nBest regards' in b) for 0)
    else b || E'\n\n' || p_line end
  from (select regexp_replace(p_body, '\s+$', '') as b) x
$$;

with links(kind, line) as (values
  ('awaiting_ce',             'Log in here: {site}/staff/?tab=approvals'),
  ('awaiting_ce_revised',     'Log in here: {site}/staff/?tab=approvals'),
  ('reviewer_accepted',       'Log in here: {site}/staff/?tab=approvals'),
  ('ce_feedback',             'Log in here: {site}/staff/?tab=reviews'),
  ('ce_finalized',            'Log in here: {site}/staff/?tab=reviews'),
  ('decision_followup',       'Log in here: {site}/staff/?tab=reviews'),
  ('review_assigned',         'Log in here: {site}/staff/?tab=reviews'),
  ('withdrawn',               'Log in here: {site}/staff/?tab=reviews'),
  ('clarification_answered',  'Log in here: {site}/staff/?tab=status'),
  ('new_submission',          'Log in here: {site}/staff/?tab=status'),
  ('reviewer_declined',       'Log in here: {site}/staff/?tab=assign'),
  ('unassigned_conflict',     'Log in here: {site}/staff/?tab=assign'),
  ('unassigned_new',          'Log in here: {site}/staff/?tab=assign'),
  ('unassigned_revised',      'Log in here: {site}/staff/?tab=assign'),
  ('clarification_requested', 'Author portal: {site}/portal/'),
  ('decision_accepted',       'Author portal: {site}/portal/'),
  ('decision_rejected',       'Author portal: {site}/portal/'),
  ('decision_waitlisted',     'Author portal: {site}/portal/'),
  ('format_oral',             'Author portal: {site}/portal/'),
  ('format_poster',           'Author portal: {site}/portal/'),
  ('schedule_oral',           'Author portal: {site}/portal/'),
  ('schedule_poster',         'Author portal: {site}/portal/'),
  ('submission_received',     'Author portal: {site}/portal/'),
  ('submission_revised',      'Author portal: {site}/portal/')
)
update email_templates t
set body = case when t.body ~ '/(staff|portal)/' then t.body else pg_temp.add_email_link(t.body, l.line) end,
    default_body = case when t.default_body ~ '/(staff|portal)/' then t.default_body else pg_temp.add_email_link(t.default_body, l.line) end
from links l
where t.kind = l.kind;

-- Show {site} in the editor's list of fill-ins.
update email_templates set vars = btrim(vars || ' site')
where vars !~ '(^| )site( |$)' and body ~ '\{site\}';
