/**
 * Supabase provider for the Follows domain (Phase 1 Step 10). Selected only when
 * `VITE_BACKEND_follows=supabase` (staging). Production keeps the flag unset and
 * stays on Base44; `follows/base44.ts` is unchanged and remains the fallback.
 *
 * Security model — relied on, never weakened:
 *   - `follows_select` (0017): `using (true)` — public read.
 *   - `follows_insert` (0017): `with check (follower_id = auth.uid())`. The
 *     provider stamps `follower_id` from the verified session — a
 *     client-supplied `follower_id` is never used as the value.
 *   - `follows_delete` (0017): `follower_id = auth.uid() or is_admin()`. The
 *     provider scopes every delete to the session user.
 *   - No `follows_update` policy — a follow row is immutable (and the contract
 *     has no update). The `follows_target_chk` CHECK enforces the polymorphism.
 *
 * `target_id` is a `generated always as (coalesce(venue_id, artist_id,
 * event_id, target_user_id)) stored` column: read straight through, never
 * written. Repeated follows are idempotent — a `unique(follower_id,
 * target_type, target_id)` violation returns the existing row.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import { type Follow, FOLLOW_TARGET_TYPES, FOLLOW_TARGET_COLUMN } from './types';

/** Row → the Base44 `Follow` shape components read. */
function toFollow(row: Record<string, unknown> | null): Follow {
  const r = row ?? {};
  return {
    ...r,
    id: String(r.id ?? ''),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  } as Follow;
}

/** The verified session user id — the authoritative `follower_id`. */
async function sessionUserId(): Promise<string> {
  const { data, error } = await getSupabase().auth.getUser();
  if (error || !data.user?.id) throw new Error('Not signed in');
  return data.user.id;
}

const isUniqueViolation = (e: { code?: string; message?: string }): boolean =>
  e.code === '23505' || /duplicate key value|unique constraint/i.test(e.message ?? '');

export async function listFollows(params: ListParams = {}): Promise<Follow[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('follows').select('*');

  for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
    if (k === 'created_date') continue; // not a filter the app uses
    q = q.eq(k, v as never); // follower_id / target_type / target_id are all real/generated columns
  }
  if (sort) {
    const desc = sort.startsWith('-');
    const raw = desc ? sort.slice(1) : sort;
    q = q.order(raw === 'created_date' ? 'created_at' : raw, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toFollow);
}

/**
 * Direct RLS'd INSERT. `follower_id` is the verified session user (a
 * client-supplied value is ignored); `target_type` picks the typed FK column;
 * `target_id` is generated, never sent. A repeat follow returns the existing
 * row instead of erroring.
 */
export async function createFollow(data: Partial<Follow>): Promise<Follow> {
  const targetType = String(data.target_type ?? '');
  const targetId = data.target_id;
  if (!(FOLLOW_TARGET_TYPES as readonly string[]).includes(targetType)) {
    throw new Error(`createFollow: unknown target_type ${JSON.stringify(data.target_type)}`);
  }
  if (targetId == null || targetId === '') throw new Error('createFollow: target_id is required');

  const followerId = await sessionUserId();
  const row: Record<string, unknown> = {
    follower_id: followerId,
    target_type: targetType,
    [FOLLOW_TARGET_COLUMN[targetType as keyof typeof FOLLOW_TARGET_COLUMN]]: targetId,
  };

  const sb = getSupabase();
  const { data: created, error } = await sb.from('follows').insert(row).select('*').single();
  if (error) {
    if (isUniqueViolation(error)) {
      const { data: existing } = await sb
        .from('follows').select('*')
        .eq('follower_id', followerId).eq('target_type', targetType).eq('target_id', targetId)
        .maybeSingle();
      if (existing) return toFollow(existing);
    }
    throw error;
  }
  return toFollow(created);
}

/**
 * Unfollow. Scoped to the session user regardless of the `where` passed;
 * `target_type` / `target_id` narrow it (matching the Base44 `deleteMany`
 * contract used by `useFollows`).
 */
export async function deleteFollows(where: Record<string, unknown>): Promise<unknown> {
  const followerId = await sessionUserId();
  let q = getSupabase().from('follows').delete().eq('follower_id', followerId);
  if (where.target_type != null) q = q.eq('target_type', String(where.target_type));
  if (where.target_id != null && where.target_id !== '') {
    q = q.eq('target_id', where.target_id as never);
  }
  const { error } = await q;
  if (error) throw error;
  return { ok: true };
}
