-- Professional profiles (artist / promoter / staff). Owning a row grants a
-- dashboard, NOT verification and NOT privilege (blueprint §4). One per user.
-- Also the event_artists lineup link (needs artists).

create table public.artists (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles(id) on delete cascade,
  stage_name         text not null,
  real_name          text,
  bio                text,
  city               text,
  genres             text[] not null default '{}',
  photo_path         text,
  cover_path         text,
  social_links       jsonb,
  sample_links       text[] not null default '{}',
  -- server-owned except the none/rejected -> pending self-transition (guard).
  verification_status public.verification_status not null default 'none',
  admin_feedback     text,
  follower_count     integer not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (user_id)
);
create index artists_user_idx  on public.artists (user_id);
create index artists_verif_idx on public.artists (verification_status);
create trigger artists_set_updated_at
  before update on public.artists for each row execute function public.set_updated_at();

create table public.promoter_profiles (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles(id) on delete cascade,
  organization_name  text not null,
  bio                text,
  city               text,
  contact_email      text,
  contact_phone      text,
  website            text,
  social_links       jsonb,
  verification_status public.verification_status not null default 'none',
  admin_feedback     text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (user_id)
);
create index promoter_profiles_user_idx on public.promoter_profiles (user_id);
create trigger promoter_profiles_set_updated_at
  before update on public.promoter_profiles for each row execute function public.set_updated_at();

create table public.staff_profiles (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles(id) on delete cascade,
  full_name          text not null,
  bio                text,
  experience_years   integer,
  specialties        text[] not null default '{}',
  city               text,
  photo_path         text,
  venue_id           uuid references public.venues(id) on delete set null,
  association_status public.staff_assoc_status not null default 'none',
  approved_by        uuid references public.profiles(id) on delete set null,
  approved_at        timestamptz,
  verification_status public.verification_status not null default 'none',
  admin_feedback     text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (user_id)
);
create index staff_profiles_user_idx  on public.staff_profiles (user_id);
create index staff_profiles_venue_idx on public.staff_profiles (venue_id);
create trigger staff_profiles_set_updated_at
  before update on public.staff_profiles for each row execute function public.set_updated_at();

-- Lineup link
create table public.event_artists (
  id           uuid primary key default gen_random_uuid(),
  event_id     uuid not null references public.events(id)  on delete cascade,
  artist_id    uuid not null references public.artists(id) on delete cascade,
  requested_by uuid references public.profiles(id) on delete set null,
  billing      public.ea_billing not null default 'support',
  status       public.ea_status  not null default 'pending',
  requested_at timestamptz not null default now(),
  responded_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (event_id, artist_id)
);
create index event_artists_event_idx  on public.event_artists (event_id);
create index event_artists_artist_idx on public.event_artists (artist_id);
create index event_artists_evstat_idx on public.event_artists (event_id, status);
create trigger event_artists_set_updated_at
  before update on public.event_artists for each row execute function public.set_updated_at();
