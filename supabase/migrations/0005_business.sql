-- Canonical business identity (blueprint fix #1 + #2).
--   businesses            — the legal entity
--   business_members      — user <-> business, with a member role
--   business_applications — the vetting workflow for a business
-- A user is never "a business"; they are a member of one.

create table public.businesses (
  id                  uuid primary key default gen_random_uuid(),
  legal_name          text not null,
  trading_name        text,
  business_type       text not null,
  registration_number text,
  vat_number          text,
  contact_email       text,
  contact_phone       text,
  description         text,
  logo_path           text,
  -- server-owned (guard trigger): only reviewVerification / admin may change.
  verification_status public.verification_status not null default 'none',
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create unique index businesses_regno_uniq
  on public.businesses (registration_number)
  where registration_number is not null;
create index businesses_verif_idx on public.businesses (verification_status);

create trigger businesses_set_updated_at
  before update on public.businesses
  for each row execute function public.set_updated_at();

create table public.business_members (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id     uuid not null references public.profiles(id)  on delete cascade,
  role        public.member_role not null,
  invited_by  uuid references public.profiles(id) on delete set null,
  joined_at   timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (business_id, user_id)
);
create index business_members_user_idx on public.business_members (user_id);
create index business_members_biz_idx  on public.business_members (business_id);

create trigger business_members_set_updated_at
  before update on public.business_members
  for each row execute function public.set_updated_at();

create table public.business_applications (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references public.businesses(id) on delete cascade,
  status         public.app_status not null default 'draft',
  submitted_at   timestamptz,
  reviewed_at    timestamptz,
  reviewer_id    uuid references public.profiles(id) on delete set null,
  admin_feedback text,
  liquor_license boolean not null default false,
  venue_id       uuid,          -- FK added in 0006 after venues exists
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
-- one non-terminal application per business
create unique index business_applications_open_uniq
  on public.business_applications (business_id)
  where status not in ('approved','rejected');
create index business_applications_status_idx on public.business_applications (status);
create index business_applications_biz_idx    on public.business_applications (business_id);

create trigger business_applications_set_updated_at
  before update on public.business_applications
  for each row execute function public.set_updated_at();
