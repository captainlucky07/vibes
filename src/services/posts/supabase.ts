/**
 * Supabase provider for the Posts domain — posts + likes (Phase 1 Step 11).
 * Selected only when `VITE_BACKEND_posts=supabase` (staging). Production keeps
 * the flag unset and stays on Base44; `posts/base44.ts` is unchanged.
 *
 * Likes live in this domain seam (as established — `createLike` / `deleteLikes`
 * are part of the `posts` contract, not a separate `services/likes`), so they
 * follow `VITE_BACKEND_posts`.
 *
 * Security model — relied on, never weakened:
 *   - `posts_select` (0017): `status='active' OR author_id=auth.uid() OR
 *     is_moderator()` — a hidden / removed post is invisible to everyone but its
 *     author and moderators. The client never has to filter.
 *   - `posts_insert` (0017): `with check (author_id = auth.uid())` — the
 *     provider stamps `author_id` from the verified session.
 *   - `posts_update` / `posts_delete` (0017): author OR moderator. A non-owner
 *     non-moderator sees 0 rows (`updatePost` throws "not permitted").
 *   - `likes` PK `(post_id, user_id)` is the uniqueness. `likes_insert`:
 *     `user_id = auth.uid()` (provider stamps it); `likes_delete`: own or admin.
 *     A repeat like is idempotent.
 *
 * MEDIA: `media_url` ↔ `media_path` verbatim. Existing values are Base44 CDN
 * URLs; Step 11 migrates posts at the data/service layer only — the dedicated
 * Storage migration is a later step and NEVER rewrites these URLs.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import { toPublicUrl, toStoragePath } from '../storage/supabase';
import {
  type Post, type LikeRef, POST_WRITE_FIELDS,
  TYPE_TO_MEDIA_KIND, MEDIA_KIND_TO_TYPE,
} from './types';

const COLUMN_ALIAS: Record<string, string> = {
  user_name: 'author_name',
  user_avatar: 'author_avatar',
  media_url: 'media_path',
};

/** Columns whose stored value is a Storage path (Step 13). */
const MEDIA_PATH_COLS = new Set(['media_path', 'author_avatar']);

// author_name / author_avatar are real (denormalised) columns; profiles_public
// is the fallback (`profiles_select` blocks reading another user's profile).
// The `!author_id` hint disambiguates the embed — `likes` / `comments` create a
// second (m2m) `posts`↔`profiles` relationship that PostgREST would otherwise
// reject as ambiguous.
const SELECT = '*, author:profiles_public!author_id(display_name, avatar_path), venues(name), events(title)';

/** Row (+ embeds) → the Base44 `Post` shape components read. */
function toPost(row: Record<string, unknown> | null): Post {
  const r = row ?? {};
  const author = r.author as { display_name?: string; avatar_path?: string } | null | undefined;
  const venue = r.venues as { name?: string } | null | undefined;
  const event = r.events as { title?: string } | null | undefined;
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    user_id: (r.author_id as string | undefined) ?? (r.user_id as string | undefined),
    user_name: (r.author_name as string | undefined) ?? author?.display_name ?? (r.user_name as string | undefined),
    user_avatar: toPublicUrl(r.author_avatar) ?? toPublicUrl(author?.avatar_path) ?? toPublicUrl(r.user_avatar),
    type: MEDIA_KIND_TO_TYPE[r.media_kind as string] ?? (r.type as string | undefined),
    media_url: toPublicUrl(r.media_path) ?? toPublicUrl(r.media_url),
    venue_name: venue?.name ?? (r.venue_name as string | undefined),
    event_name: event?.title ?? (r.event_name as string | undefined),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.author;
  delete out.venues;
  delete out.events;
  return out as Post;
}

function whitelist(patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!(POST_WRITE_FIELDS as readonly string[]).includes(k)) continue;
    if (k === 'type') {
      out.media_kind = TYPE_TO_MEDIA_KIND[String(v)] ?? 'photo';
      continue;
    }
    const col = COLUMN_ALIAS[k] ?? k;
    let val: unknown = v;
    if ((k === 'venue_id' || k === 'event_id') && (v === '' || v === undefined)) val = null;
    else if (MEDIA_PATH_COLS.has(col)) val = toStoragePath(v);
    out[col] = val;
  }
  return out;
}

async function sessionUserId(): Promise<string> {
  const { data, error } = await getSupabase().auth.getUser();
  if (error || !data.user?.id) throw new Error('Not signed in');
  return data.user.id;
}

const isUniqueViolation = (e: { code?: string; message?: string }): boolean =>
  e.code === '23505' || /duplicate key value|unique constraint/i.test(e.message ?? '');

/* -------------------------------------------------------------------------- */
/*  posts                                                                      */
/* -------------------------------------------------------------------------- */

export async function listPosts(params: ListParams = {}): Promise<Post[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('posts').select(SELECT).is('deleted_at', null);

  for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
    if (k === 'created_date') continue;
    q = q.eq(k === 'user_id' ? 'author_id' : k, v as never);
  }
  if (sort) {
    const desc = sort.startsWith('-');
    const raw = desc ? sort.slice(1) : sort;
    q = q.order(raw === 'created_date' ? 'created_at' : raw, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toPost);
}

/** Direct RLS'd INSERT. `author_id` = the verified session user. */
export async function createPost(data: Partial<Post>): Promise<Post> {
  const row = whitelist(data as Record<string, unknown>);
  row.author_id = await sessionUserId();
  // server-owned — never accepted from the client
  delete row.likes_count;
  delete row.comments_count;

  const { data: created, error } = await getSupabase()
    .from('posts').insert(row).select(SELECT).single();
  if (error) throw error;
  return toPost(created);
}

/**
 * Direct RLS'd UPDATE — the post's author or a moderator. A non-owner
 * non-moderator sees 0 rows. (A venue owner moderating a customer's post at
 * their venue is NOT covered — the same limitation as Base44; see the Step 11
 * report.)
 */
export async function updatePost(id: string, patch: Partial<Post>): Promise<Post> {
  const row = whitelist(patch as Record<string, unknown>);
  if (Object.keys(row).length === 0) throw new Error('updatePost: no permitted fields in the patch');

  const { data, error } = await getSupabase()
    .from('posts').update(row).eq('id', id).select(SELECT).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('updatePost: not permitted (the post author or a moderator only)');
  return toPost(data);
}

/* -------------------------------------------------------------------------- */
/*  likes                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Like a post. `user_id` is the verified session user (a client-supplied
 * `userId` is ignored). A repeat like is idempotent — the `(post_id, user_id)`
 * PK violation resolves to the existing row.
 */
export async function createLike(args: { userId: string; postId: string }): Promise<LikeRef> {
  const userId = await sessionUserId();
  const row = { post_id: args.postId, user_id: userId };
  const { data, error } = await getSupabase()
    .from('likes').insert(row).select('post_id, user_id').single();
  if (error) {
    if (isUniqueViolation(error)) return row;
    throw error;
  }
  return data as LikeRef;
}

/** Remove the caller's like for a post. Scoped to the session user. */
export async function deleteLikes(args: { userId: string; postId: string }): Promise<unknown> {
  const userId = await sessionUserId();
  const { error } = await getSupabase()
    .from('likes').delete().eq('post_id', args.postId).eq('user_id', userId);
  if (error) throw error;
  return { ok: true };
}
