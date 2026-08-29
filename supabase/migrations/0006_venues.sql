-- Venues. One business -> many venues.

create table public.venues (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null references public.businesses(id) on delete restrict,
  name              text not null,
  type              public.venue_type not null default 'club',
  city              text not null,
  address           text,
  lat               double precision,
  lng               double precision,
  timezone          text not null default 'Africa/Johannesburg',
  description        text,
  logo_path         text,
  cover_path        text,
  photos            text[] not null default '{}',
  music_genres      text[] not null default '{}',
  hours             jsonb,
  phone             text,
  email             text,
  social_links      jsonb,
  vibe_score        integer not null default 0,
  follower_count    integer not null default 0,
  -- server-owned (guard trigger): only setVenueVerified / setFeatured / admin.
  verified          boolean not null default false,
  verification_type text,
  featured          boolean not null default false,
  subscription_tier text not null default 'free',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  constraint venues_lat_chk check (lat is null or lat between -90 and 90),
  constraint venues_lng_chk check (lng is null or lng between -180 and 180),
  constraint venues_tier_chk check (subscription_tier in ('free','pro','premium'))
);
create index venues_city_idx  on public.venues (city) where deleted_at is null;
create index venues_biz_idx    on public.venues (business_id);
create index venues_verified_idx on public.venues (verified) where deleted_at is null;
create index venues_featured_idx on public.venues (featured) where featured;
-- plain composite btree; earth-distance GiST is deferred (see 0001).
create index venues_latlng_idx on public.venues (lat, lng) where lat is not null and lng is not null;

create trigger venues_set_updated_at
  before update on public.venues
  for each row execute function public.set_updated_at();

-- close the loop from 0005
alter table public.business_applications
  add constraint business_applications_venue_fk
  foreign key (venue_id) references public.venues(id) on delete set null;
