/**
 * Posts + likes.
 *
 * The runtime shape components read is the Base44 `Post` / `Like`. The Supabase
 * schema (`public.posts` / `public.likes`, migration 0009) differs:
 *   - column `author_id`     ← app `user_id`      (stamped from the session)
 *   - column `author_name`   ↔ app `user_name`    (denormalised — a real column)
 *   - column `author_avatar` ↔ app `user_avatar`
 *   - column `media_path`    ↔ app `media_url`    (a Base44 CDN URL until the
 *     dedicated Storage migration — NEVER rewritten in Step 11)
 *   - column `media_kind` (photo|video|none) ↔ app `type` (photo|video|checkin):
 *     `checkin` ↔ `none` (the app uses "checkin" to mean "a post with no media")
 *   - `venue_name` / `event_name` — NOT columns; `posts/supabase.ts` (Phase 1
 *     Step 11) derives them from `venues(name)` / `events(title)` on read.
 *   - column `created_at` → `created_date`
 *   - `likes_count` / `comments_count` are plain integer columns, migrated as a
 *     STATIC snapshot — no trigger keeps them live (same as `follower_count`).
 *
 * RLS (0017): read = `status='active' OR author_id=auth.uid() OR is_moderator()`;
 * insert = `author_id = auth.uid()`; update / delete = author OR moderator.
 * `public.likes` PK is `(post_id, user_id)` — that is the like uniqueness;
 * there is no `id` column. `likes_select` is public; insert = `user_id =
 * auth.uid()`; delete = `user_id = auth.uid() OR is_admin()`.
 */
export interface Post {
  id: string;
  /** app reads `user_id`; the column is `author_id` */
  user_id?: string;
  author_id?: string;
  /** app reads `user_name`; the column is `author_name` */
  user_name?: string;
  /** app reads `user_avatar`; the column is `author_avatar` */
  user_avatar?: string;
  /** app `type` (photo|video|checkin) ↔ column `media_kind` (photo|video|none) */
  type?: string;
  venue_id?: string;
  /** derived on read from `venues(name)` (no column) */
  venue_name?: string;
  event_id?: string;
  /** derived on read from `events(title)` (no column) */
  event_name?: string;
  /** app reads `media_url`; the column is `media_path` (a URL until storage migrates) */
  media_url?: string;
  media_path?: string;
  caption?: string;
  artist_tags?: string[];
  status?: string;
  /** static snapshot — not trigger-maintained */
  likes_count?: number;
  comments_count?: number;
  /** Base44 emits `created_date`; the column is `created_at` */
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

export interface LikeRef {
  user_id?: string;
  post_id?: string;
  [k: string]: unknown;
}

/** `public.post_status`. Base44's `Post.status` enum is the same set. */
export const POST_STATUSES = ['active', 'hidden', 'removed'] as const;

/** app `Post.type` values. */
export const POST_TYPES = ['photo', 'video', 'checkin'] as const;

/** app `type` → `public.media_kind`. */
export const TYPE_TO_MEDIA_KIND: Record<string, string> = {
  photo: 'photo', video: 'video', checkin: 'none',
};
/** `public.media_kind` → app `type`. */
export const MEDIA_KIND_TO_TYPE: Record<string, string> = {
  photo: 'photo', video: 'video', none: 'checkin',
};

/**
 * Input keys the provider forwards to a `public.posts` INSERT / UPDATE (after
 * aliasing `user_name`→`author_name`, `user_avatar`→`author_avatar`,
 * `media_url`→`media_path`, `type`→`media_kind`). Dropped: `id`, `user_id`
 * (stamped from the session), `venue_name` / `event_name` (derived),
 * `likes_count` / `comments_count` (server-owned counters), `created_*`.
 */
export const POST_WRITE_FIELDS = [
  'user_name', 'user_avatar', 'type', 'media_url', 'caption',
  'venue_id', 'event_id', 'artist_tags', 'status',
] as const;
