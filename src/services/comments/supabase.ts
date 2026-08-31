/**
 * Supabase provider for the Comments domain (Phase 1 Step 11). Selected only
 * when `VITE_BACKEND_comments=supabase` (staging). Production keeps the flag
 * unset and stays on Base44; `comments/base44.ts` is unchanged.
 *
 * Security model — relied on, never weakened:
 *   - `comments_select` (0017): `status='active' OR author_id=auth.uid() OR
 *     is_moderator()` — a removed comment is invisible to non-authors.
 *   - `comments_insert` (0017): `with check (author_id = auth.uid())` — the
 *     provider stamps `author_id` from the verified session.
 *   - `comments_update` / `comments_delete` (0017): author OR moderator (the
 *     contract exposes neither — read + create only).
 *
 * Field mapping: `author_id` ↔ `user_id`, `body` ↔ `text`; `user_name` /
 * `user_avatar` are derived from `profiles_public` (a plain `profiles` embed
 * returns null for another user's row — `profiles_select` is
 * `id = auth.uid() OR is_admin()`). `created_at` → `created_date`.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import { type Comment, COMMENT_WRITE_FIELDS } from './types';

// `!author_id` disambiguates: `comments.post_id → posts → profiles` is a second
// (m2m) `comments`↔`profiles` relationship PostgREST would otherwise reject.
const SELECT = '*, author:profiles_public!author_id(display_name, avatar_path)';
const WHERE_ALIAS: Record<string, string> = { user_id: 'author_id' };
const WRITE_ALIAS: Record<string, string> = { text: 'body' };

/** Row (+ embedded author) → the Base44 `Comment` shape components read. */
function toComment(row: Record<string, unknown> | null): Comment {
  const r = row ?? {};
  const author = r.author as { display_name?: string; avatar_path?: string } | null | undefined;
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    user_id: (r.author_id as string | undefined) ?? (r.user_id as string | undefined),
    user_name: author?.display_name ?? (r.user_name as string | undefined),
    user_avatar: author?.avatar_path ?? (r.user_avatar as string | undefined),
    text: (r.body as string | undefined) ?? (r.text as string | undefined),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.author;
  return out as Comment;
}

async function sessionUserId(): Promise<string> {
  const { data, error } = await getSupabase().auth.getUser();
  if (error || !data.user?.id) throw new Error('Not signed in');
  return data.user.id;
}

export async function listComments(params: ListParams = {}): Promise<Comment[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('comments').select(SELECT).is('deleted_at', null);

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
  return (data ?? []).map(toComment);
}

/** Direct RLS'd INSERT. `author_id` = the verified session user. */
export async function createComment(data: Partial<Comment>): Promise<Comment> {
  const row: Record<string, unknown> = { author_id: await sessionUserId() };
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (!(COMMENT_WRITE_FIELDS as readonly string[]).includes(k)) continue;
    row[WRITE_ALIAS[k] ?? k] = v;
  }

  const { data: created, error } = await getSupabase()
    .from('comments').insert(row).select(SELECT).single();
  if (error) throw error;
  return toComment(created);
}
