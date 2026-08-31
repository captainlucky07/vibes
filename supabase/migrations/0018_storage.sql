-- Phase 1 Step 13 — Supabase Storage: buckets, object RLS, and the one
-- additive column the storage migration needs.
--
-- ADDITIVE ONLY. Migrations 0001–0017 are unchanged. On real Supabase the
-- `storage` schema, `storage.objects` (RLS already enabled, zero policies) and
-- `storage.buckets` already exist — this migration only INSERTs bucket rows and
-- CREATEs named policies. The RLS test harness scaffolds a minimal `storage`
-- schema in `supabase/tests/rls/_shim.sql` so the same statements apply on
-- pglite.
--
-- BUCKET LAYOUT (see docs/ARCHITECTURE.md §3):
--   uploads       PUBLIC   — every client upload. Folder 1 = the uploader's
--                            auth.uid(); a signed-in user may only write there.
--   media         PUBLIC   — output of the storage migration only (service role
--                            bypasses RLS; NO client write policy, like
--                            check_ins / reward_ledger). Path: {domain}/{id}/…
--   verification  PRIVATE  — client private documents. Folder 1 = uploader
--                            auth.uid(); reads are brokered by the admin-only
--                            `viewVerificationDoc` Edge Function (short-lived
--                            signed URL). No public read.

-- ── promoter photo column (Step 9 schema gap #3 — approved, additive) ──────
alter table public.promoter_profiles add column if not exists photo_path text;

-- ── safe object-name check: no traversal, not absolute, safe charset ──────
create or replace function public.storage_path_is_safe(name text)
returns boolean
language sql
immutable
as $$
  select name is not null
     and length(name) between 3 and 512
     and name !~ '(^|/)\.\.(/|$)'      -- no ".." path segment
     and left(name, 1) <> '/'          -- not an absolute path
     and position('\' in name) = 0     -- no backslash
     and name ~ '^[A-Za-z0-9._/-]+$'   -- safe charset only
$$;

-- ── buckets ─────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('uploads', 'uploads', true, 26214400,
   array['image/png','image/jpeg','image/webp','image/gif',
         'video/mp4','video/webm','video/quicktime']),
  ('media', 'media', true, 52428800,
   array['image/png','image/jpeg','image/webp','image/gif',
         'video/mp4','video/webm','video/quicktime']),
  ('verification', 'verification', false, 26214400,
   array['image/png','image/jpeg','image/webp','application/pdf'])
on conflict (id) do nothing;

-- ── storage.objects policies ────────────────────────────────────────────
-- RLS is already enabled on storage.objects (real Supabase + the test shim);
-- this migration only adds policies.

-- uploads --------------------------------------------------------------------
create policy "uploads_public_read"
  on storage.objects for select
  using (bucket_id = 'uploads');

create policy "uploads_owner_insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'uploads'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.storage_path_is_safe(name)
  );

create policy "uploads_owner_update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'uploads'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'uploads'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.storage_path_is_safe(name)
  );

create policy "uploads_owner_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'uploads'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

-- media ---------------------------------------------------------------------
-- world-readable; NO client write policy at all -> only the service role (the
-- storage migration) can write, exactly like check_ins / reward_ledger.
create policy "media_public_read"
  on storage.objects for select
  using (bucket_id = 'media');

-- verification -------------------------------------------------------------
-- PRIVATE. A signed-in user touches ONLY their own uid folder; an admin may
-- read any. There is no public-read policy. Real document access is a
-- short-lived signed URL from the viewVerificationDoc Edge Function.
create policy "verification_owner_or_admin_read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'verification'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

create policy "verification_owner_insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'verification'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.storage_path_is_safe(name)
  );

create policy "verification_owner_or_admin_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'verification'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );
-- no verification UPDATE policy (documents are effectively immutable).
