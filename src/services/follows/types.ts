/**
 * Follows.
 *
 * The runtime shape components read is the Base44 `Follow` — a flat
 * `{ follower_id, target_type, target_id }`. The Supabase schema
 * (`public.follows`, migration 0009) replaces the untyped `target_id` with four
 * real FK columns (`venue_id` / `artist_id` / `event_id` / `target_user_id`)
 * plus a `CHECK` that exactly one is set for the given `target_type`, and a
 * `target_id` column `generated always as (coalesce(...)) stored`.
 *
 * `follows/supabase.ts` (Phase 1 Step 10) maps between the two:
 *   - on write: `target_type` picks which typed column gets `target_id`;
 *     `target_id` itself is never written (it is generated).
 *   - on read: the generated `target_id` column is already the target uuid, so
 *     it maps 1:1 to the Base44 field. `created_at` → `created_date`.
 *
 * RLS (0017): public read; `follows_insert with check (follower_id =
 * auth.uid())`; `follows_delete using (follower_id = auth.uid() or is_admin())`;
 * NO update policy (a follow row is immutable). The provider stamps
 * `follower_id` from the verified session — a client-supplied value is ignored.
 */
export interface Follow {
  id: string;
  follower_id?: string;
  target_type?: string;
  /** the target's id — a venue / artist / event / user id, per `target_type` */
  target_id?: string;
  /** Base44 emits `created_date`; the column is `created_at` */
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

/** `public.follow_target`. Base44's `Follow.target_type` enum is the same set. */
export const FOLLOW_TARGET_TYPES = ['venue', 'artist', 'event', 'user'] as const;

/** `target_type` → the `public.follows` FK column that carries `target_id`. */
export const FOLLOW_TARGET_COLUMN: Record<(typeof FOLLOW_TARGET_TYPES)[number], string> = {
  venue: 'venue_id',
  artist: 'artist_id',
  event: 'event_id',
  user: 'target_user_id',
};
