-- File storage (Supabase Storage, free tier: 1 GB).
--   abstract-files : PRIVATE. Optional PDF attached by the author, stored at
--                    <owner uid>/<file>. Owners and administrators can read;
--                    reviewers read attachments only through signed links the
--                    admin generates (attachments are excluded under blind review).
--   public-files   : PUBLIC. The research-topics PDF, speaker photos, etc.
--                    Uploaded by communications editors, served as-is.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('abstract-files', 'abstract-files', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('public-files', 'public-files', true, 26214400, array['application/pdf','image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

drop policy if exists "authors upload own" on storage.objects;
create policy "authors upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'abstract-files' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "authors read own" on storage.objects;
create policy "authors read own" on storage.objects for select to authenticated
  using (bucket_id = 'abstract-files' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- No author delete policy: files referenced by a submitted version must persist.

drop policy if exists "editors manage public files" on storage.objects;
create policy "editors manage public files" on storage.objects for all to authenticated
  using (bucket_id = 'public-files' and public.can_edit_content())
  with check (bucket_id = 'public-files' and public.can_edit_content());
