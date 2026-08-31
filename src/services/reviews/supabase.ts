/**
 * Supabase provider for the Reviews domain (Phase 1 Step 10). Selected only when
 * `VITE_BACKEND_reviews=supabase` (staging). Production keeps the flag unset and
 * stays on Base44; `reviews/base44.ts` is unchanged and remains the fallback.
 *
 * Security model — relied on, never weakened:
 *   - `reviews_select` (0017): `status = 'active' OR author_id = auth.uid() OR
 *     is_moderator()` — a hidden review is invisible to everyone but its author
 *     and moderators. The client never has to filter.
 *   - `reviews_insert` (0017): `with check (author_id = auth.uid())`. The
 *     provider stamps `author_id` from the verified session.
 *   - `reviews_update` / `reviews_delete` (0017): author OR moderator (the
 *     contract exposes neither — read + create only).
 *   - `unique(venue_id, author_id) where deleted_at is null` → one active
 *     review per author per venue; `CHECK (rating between 1 and 5)`.
 *
 * Field mapping: `author_id` ↔ `user_id`, `body` ↔ `text`; `user_name` is
 * derived from the embedded author display name; `created_at` → `created_date`.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import { type Review, REVIEW_WRITE_FIELDS } from './types';

// The author's public display name. `profiles_select` (0017) is
// `id = auth.uid() OR is_admin()` — a user CANNOT read another user's
// `profiles` row — so a plain `profiles(...)` embed returns null for everyone
// else's reviews. `public.profiles_public` (0004, `security_invoker = off`) is
// the sanctioned public read surface (id / display_name / username /
// avatar_path / city / is_verified). PostgREST resolves the embed via the
// underlying `profiles.id` FK on `reviews.author_id`.
const SELECT = '*, author:profiles_public(display_name)';

const WHERE_ALIAS: Record<string, string> = { user_id: 'author_id' };
const WRITE_ALIAS: Record<string, string> = { text: 'body' };

/** Row (+ embedded author) → the Base44 `Review` shape components read. */
function toReview(row: Record<string, unknown> | null): Review {
  const r = row ?? {};
  const author = r.author as { display_name?: string } | null | undefined;
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    user_id: (r.author_id as string | undefined) ?? (r.user_id as string | undefined),
    user_name: author?.display_name ?? (r.user_name as string | undefined),
    text: (r.body as string | undefined) ?? (r.text as string | undefined),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.author;
  return out as Review;
}

async function sessionUserId(): Promise<string> {
  const { data, error } = await getSupabase().auth.getUser();
  if (error || !data.user?.id) throw new Error('Not signed in');
  return data.user.id;
}

export async function listReviews(params: ListParams = {}): Promise<Review[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('reviews').select(SELECT).is('deleted_at', null);

  for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
    if (k === 'created_date') continue;
    q = q.eq(WHERE_ALIAS[k] ?? k, v as never);
  }
  if (sort) {
    const desc = sort.startsWith('-');
    const raw = desc ? sort.slice(1) : sort;
    q = q.order(raw === 'created_date' ? 'created_at' : raw, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toReview);
}

/**
 * Direct RLS'd INSERT. `author_id` is the verified session user. A second
 * review for the same venue by the same author, or a rating outside 1–5, is
 * turned into a clear message. (No UI calls this today — contract parity.)
 */
export async function createReview(data: Partial<Review>): Promise<Review> {
  const row: Record<string, unknown> = { author_id: await sessionUserId() };
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (!(REVIEW_WRITE_FIELDS as readonly string[]).includes(k)) continue;
    row[WRITE_ALIAS[k] ?? k] = v;
  }

  const { data: created, error } = await getSupabase()
    .from('reviews').insert(row).select(SELECT).single();
  if (error) {
    if (error.code === '23505' || /duplicate key value|unique constraint/i.test(error.message)) {
      throw new Error('You have already reviewed this venue');
    }
    if (error.code === '23514' || /reviews_rating_chk|violates check constraint/i.test(error.message)) {
      throw new Error('Rating must be between 1 and 5');
    }
    throw error;
  }
  return toReview(created);
}
