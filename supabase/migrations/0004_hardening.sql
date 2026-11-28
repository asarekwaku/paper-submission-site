-- Hardening after the Supabase security advisor.
-- 1. Public views run with the caller's permissions (security_invoker), and
--    visitors get explicit, column-limited read access to published rows only.
-- 2. Pure helper functions get a fixed search_path.

alter view public_content set (security_invoker = true);
alter view public_settings set (security_invoker = true);

-- Published page text: anyone may read published blocks, and visitors only
-- the published columns (never body_draft).
drop policy if exists content_public_read on content_blocks;
create policy content_public_read on content_blocks for select to anon, authenticated
  using (body_published is not null);
revoke select on content_blocks from anon;
grant select (key, title, body_published, published_at) on content_blocks to anon;

-- Event settings: one row; visitors may read only the public columns.
drop policy if exists settings_public_read on event_settings;
create policy settings_public_read on event_settings for select to anon, authenticated using (id = 1);
revoke select on event_settings from anon;
grant select (id, name, short_name, tagline, venue, venue_detail, day1, day2, call_opens, deadline, late_enabled,
  late_opens, late_closes, decisions_release_at, confirm_deadline, word_limit, registration_url, materials_url,
  mailbox, accessibility_contact, topics_pdf_url) on event_settings to anon;

alter function word_count(text) set search_path = '';
alter function fmt_et(timestamptz) set search_path = '';
alter function clean_draft(jsonb) set search_path = '';
