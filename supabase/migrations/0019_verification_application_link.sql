-- Phase 1 Step 14C — link a verification request to the business application that
-- prompted it.
--
-- Base44 `VerificationDocument` carries a direct `application_id`
-- (→ business_applications.id, preserved by Step 14B). The Supabase model links a
-- document to a `verification_request`, and a request to the *business*
-- (subject_id), never to a specific application — so a document's `application_id`
-- could not be recovered on read (the admin console groups documents by it).
--
-- This adds the one missing edge. ADDITIVE ONLY: a nullable column +
-- `on delete set null`, no RLS / guard / enum / existing-column change; migrations
-- 0001–0018 are untouched. Requests for artist / promoter / staff subjects (which
-- have no application) leave it null.
--
-- Written by the `submitVerificationDocument` Edge Function when it get-or-creates
-- the pending request, and by the Step 14C migration.

alter table public.verification_requests
  add column application_id uuid
    references public.business_applications(id) on delete set null;

create index verification_requests_application_idx
  on public.verification_requests (application_id);

comment on column public.verification_requests.application_id is
  'The business_applications row that prompted this request (business subjects only; null otherwise). Server-set by submitVerificationDocument / the Step 14C migration.';
