-- Verification workflow (blueprint fix #7). One request per (subject_type,
-- subject_id); documents hang off the request. Documents are NEVER public — see
-- the RLS in 0017 and the signed-URL-only access via the viewVerificationDoc fn.

create table public.verification_requests (
  id             uuid primary key default gen_random_uuid(),
  subject_type   public.subject_type not null,
  subject_id     uuid not null,
  status         public.verification_status not null default 'pending',
  reviewer_id    uuid references public.profiles(id) on delete set null,
  submitted_at   timestamptz not null default now(),
  decided_at     timestamptz,
  admin_feedback text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index verification_requests_open_uniq
  on public.verification_requests (subject_type, subject_id)
  where status not in ('verified','rejected','suspended');
create index verification_requests_subject_idx on public.verification_requests (subject_type, subject_id);
create index verification_requests_status_idx  on public.verification_requests (status);
create trigger verification_requests_set_updated_at
  before update on public.verification_requests for each row execute function public.set_updated_at();

create table public.verification_documents (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid not null references public.verification_requests(id) on delete cascade,
  uploaded_by  uuid not null references public.profiles(id) on delete cascade,
  storage_path text not null,
  doc_type     text not null,
  doc_label    text,
  file_name    text,
  status       public.doc_status not null default 'uploaded',
  notes        text,
  uploaded_at  timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index verification_documents_request_idx on public.verification_documents (request_id);
create index verification_documents_uploader_idx on public.verification_documents (uploaded_by);
create trigger verification_documents_set_updated_at
  before update on public.verification_documents for each row execute function public.set_updated_at();

-- Does auth.uid() own the subject a verification request points at?
create or replace function public.owns_verification_subject(req public.verification_requests)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return case req.subject_type
    when 'business' then exists (select 1 from public.business_members bm
                                 where bm.business_id = req.subject_id and bm.user_id = auth.uid())
    when 'artist'   then exists (select 1 from public.artists a
                                 where a.id = req.subject_id and a.user_id = auth.uid())
    when 'promoter' then exists (select 1 from public.promoter_profiles p
                                 where p.id = req.subject_id and p.user_id = auth.uid())
    when 'staff'    then exists (select 1 from public.staff_profiles s
                                 where s.id = req.subject_id and s.user_id = auth.uid())
    else false
  end;
end;
$$;
