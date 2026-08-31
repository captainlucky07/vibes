/**
 * Venue reviews.
 *
 * The runtime shape components read is the Base44 `Review`: `{ user_id,
 * user_name, venue_id, rating, text, status }`. The Supabase schema
 * (`public.reviews`, migration 0009) differs:
 *   - column `author_id` ← app `user_id`
 *   - column `body`      ← app `text`
 *   - `user_name` — NOT a column; `reviews/supabase.ts` (Phase 1 Step 10)
 *     derives it from `profiles.display_name` (embedded on read).
 *   - column `created_at` → `created_date`
 *   - `rating` has a `CHECK (rating between 1 and 5)`; a `unique(venue_id,
 *     author_id) where deleted_at is null` enforces one active review per
 *     author per venue (Base44 has no such constraint).
 *
 * RLS (0017): read = `status = 'active' OR author_id = auth.uid() OR
 * is_moderator()` (hidden reviews are invisible to non-authors); insert =
 * `author_id = auth.uid()`; update / delete = author OR moderator. The provider
 * stamps `author_id` from the verified session.
 *
 * Reviews are read-only in the current UI (VenueProfile "Reviews" tab).
 * `createReview` exists for contract parity but no component calls it.
 */
export interface Review {
  id: string;
  venue_id?: string;
  /** app reads `user_id`; the column is `author_id` */
  user_id?: string;
  author_id?: string;
  /** derived on read from `profiles.display_name` (no column) */
  user_name?: string;
  rating?: number;
  /** app reads `text`; the column is `body` */
  text?: string;
  body?: string;
  status?: string;
  /** Base44 emits `created_date`; the column is `created_at` */
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

/** `public.review_status`. Base44's `Review.status` enum is the same set. */
export const REVIEW_STATUSES = ['active', 'hidden'] as const;

/**
 * Input keys the provider forwards to a `public.reviews` INSERT (after aliasing
 * `text` → `body`). `author_id` is stamped from the session, not accepted here;
 * `user_name` has no column.
 */
export const REVIEW_WRITE_FIELDS = ['venue_id', 'rating', 'text', 'status'] as const;
