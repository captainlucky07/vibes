-- Events (venue OR community — blueprint fix #5). The lineup link is in 0008
-- (needs artists to exist first).

create table public.events (
  id                 uuid primary key default gen_random_uuid(),
  kind               public.event_kind not null default 'venue',
  venue_id           uuid references public.venues(id)   on delete restrict,
  promoter_id        uuid references public.profiles(id) on delete set null,
  host_user_id       uuid references public.profiles(id) on delete set null,
  title              text not null,
  description        text,
  start_at           timestamptz not null,
  end_at             timestamptz,
  publication_status public.publication_status not null default 'draft',
  music_genre        text,
  category           text,
  age_restriction    text,
  capacity           integer,
  hosts              text,
  contact_info       text,
  flyer_path         text,
  photos             text[] not null default '{}',
  location_text      text,        -- community events
  has_tickets        boolean not null default false,
  has_tables         boolean not null default false,
  ticket_info        text,
  table_info         text,
  price_from         numeric(10,2),
  views              integer not null default 0,
  saves              integer not null default 0,
  shares             integer not null default 0,
  -- server-owned (guard trigger): only setFeatured / admin.
  featured           boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz,
  constraint events_kind_venue_chk
    check ((kind = 'venue') = (venue_id is not null)),
  constraint events_community_host_chk
    check (kind <> 'community' or host_user_id is not null),
  constraint events_time_chk
    check (end_at is null or end_at > start_at)
);
create index events_venue_idx     on public.events (venue_id);
create index events_start_idx     on public.events (start_at);
create index events_pub_start_idx on public.events (publication_status, start_at);
create index events_promoter_idx  on public.events (promoter_id);
create index events_kind_idx      on public.events (kind);
create index events_featured_idx  on public.events (featured) where featured;

create trigger events_set_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();
