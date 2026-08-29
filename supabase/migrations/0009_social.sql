-- Social: posts, comments, likes, follows, reviews.

create table public.posts (
  id             uuid primary key default gen_random_uuid(),
  author_id      uuid not null references public.profiles(id) on delete cascade,
  author_name    text,
  author_avatar  text,
  venue_id       uuid references public.venues(id) on delete set null,
  event_id       uuid references public.events(id) on delete set null,
  media_kind     public.media_kind not null default 'photo',
  media_path     text,
  caption        text,
  artist_tags    text[] not null default '{}',
  status         public.post_status not null default 'active',
  likes_count    integer not null default 0,
  comments_count integer not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz
);
create index posts_author_idx  on public.posts (author_id);
create index posts_venue_idx   on public.posts (venue_id);
create index posts_event_idx   on public.posts (event_id);
create index posts_feed_idx    on public.posts (status, created_at desc);
create trigger posts_set_updated_at
  before update on public.posts for each row execute function public.set_updated_at();

create table public.comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts(id) on delete cascade,
  author_id  uuid not null references public.profiles(id) on delete cascade,
  body       text not null,
  status     public.comment_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index comments_post_idx on public.comments (post_id);
create trigger comments_set_updated_at
  before update on public.comments for each row execute function public.set_updated_at();

create table public.likes (
  post_id    uuid not null references public.posts(id)    on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index likes_user_idx on public.likes (user_id);

-- Constrained polymorphic follow (blueprint fix #6): one row per follow,
-- real FK to whichever target, check that exactly one matches target_type.
create table public.follows (
  id             uuid primary key default gen_random_uuid(),
  follower_id    uuid not null references public.profiles(id) on delete cascade,
  target_type    public.follow_target not null,
  venue_id       uuid references public.venues(id)   on delete cascade,
  artist_id      uuid references public.artists(id)  on delete cascade,
  event_id       uuid references public.events(id)   on delete cascade,
  target_user_id uuid references public.profiles(id) on delete cascade,
  target_id      uuid generated always as
                   (coalesce(venue_id, artist_id, event_id, target_user_id)) stored,
  created_at     timestamptz not null default now(),
  constraint follows_target_chk check (
    (target_type = 'venue'  and venue_id is not null       and artist_id is null and event_id is null and target_user_id is null) or
    (target_type = 'artist' and artist_id is not null      and venue_id is null  and event_id is null and target_user_id is null) or
    (target_type = 'event'  and event_id is not null       and venue_id is null  and artist_id is null and target_user_id is null) or
    (target_type = 'user'   and target_user_id is not null and venue_id is null  and artist_id is null and event_id is null)
  )
);
create unique index follows_uniq on public.follows (follower_id, target_type, target_id);
create index follows_follower_idx on public.follows (follower_id);
create index follows_venue_idx    on public.follows (venue_id)  where venue_id is not null;
create index follows_artist_idx   on public.follows (artist_id) where artist_id is not null;
create index follows_event_idx    on public.follows (event_id)  where event_id is not null;

create table public.reviews (
  id         uuid primary key default gen_random_uuid(),
  venue_id   uuid not null references public.venues(id)   on delete cascade,
  author_id  uuid not null references public.profiles(id) on delete cascade,
  rating     integer not null,
  body       text,
  status     public.review_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint reviews_rating_chk check (rating between 1 and 5)
);
create unique index reviews_one_per_author
  on public.reviews (venue_id, author_id) where deleted_at is null;
create index reviews_venue_idx on public.reviews (venue_id);
create trigger reviews_set_updated_at
  before update on public.reviews for each row execute function public.set_updated_at();
