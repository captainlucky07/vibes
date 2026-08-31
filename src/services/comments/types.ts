/**
 * Comments on posts.
 *
 * The runtime shape components read is the Base44 `Comment`:
 * `{ post_id, user_id, user_name, user_avatar, text, status }`. The Supabase
 * schema (`public.comments`, migration 0009) differs:
 *   - column `author_id` ← app `user_id`  (stamped from the session)
 *   - column `body`      ↔ app `text`
 *   - `user_name` / `user_avatar` — NOT columns (`comments` has no denormalised
 *     author). `comments/supabase.ts` (Phase 1 Step 11) derives them from
 *     `profiles_public.display_name` / `.avatar_path` on read.
 *   - column `created_at` → `created_date`
 *
 * RLS (0017): read = `status='active' OR author_id=auth.uid() OR is_moderator()`;
 * insert = `author_id = auth.uid()`; update / delete = author OR moderator.
 * The contract is read + create only (no component updates or deletes a comment).
 */
export interface Comment {
  id: string;
  post_id?: string;
  /** app reads `user_id`; the column is `author_id` */
  user_id?: string;
  author_id?: string;
  /** derived on read from `profiles_public.display_name` (no column) */
  user_name?: string;
  /** derived on read from `profiles_public.avatar_path` (no column) */
  user_avatar?: string;
  /** app reads `text`; the column is `body` */
  text?: string;
  body?: string;
  status?: string;
  /** Base44 emits `created_date`; the column is `created_at` */
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

/** `public.comment_status`. Base44's `Comment.status` enum is the same set. */
export const COMMENT_STATUSES = ['active', 'removed'] as const;

/**
 * Input keys the provider forwards to a `public.comments` INSERT (after
 * aliasing `text` → `body`). `author_id` is stamped from the session;
 * `user_name` / `user_avatar` have no column.
 */
export const COMMENT_WRITE_FIELDS = ['post_id', 'text', 'status'] as const;
