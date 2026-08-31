/**
 * Supabase provider for the Venues domain (Phase 1 Step 7). Selected only when
 * `VITE_BACKEND_venues=supabase` (staging). Production keeps the flag unset and
 * stays on Base44.
 *
 * Security model — this provider relies on the schema and never weakens it:
 *   - `venues_select`  : `using (true)` — public read (anon + authenticated)
 *   - `venues_update`  : `owns_venue(id) or is_admin()` (0017) +
 *                        `guard_venues` blocks verified / verification_type /
 *                        featured / subscription_tier / business_id (0015)
 *   - `venues_insert`  : business member only (0017); and `public.businesses`
 *                        has NO client INSERT — so `createVenue` goes through
 *                        the `createVenue` Edge Function (service role, verified
 *                        caller). The browser only ever holds the anon key.
 *
 * Ownership: Base44 `venues.owner_id` (a user) → Supabase `venues.business_id`
 * → `business_members` → user. `listVenues({ where: { owner_id } })` becomes
 * "venues of businesses this user is a member of".
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import { toPublicUrl, toPublicUrlList, toStoragePath, toStoragePathList } from '../storage/supabase';
import { type Venue, VENUE_UPDATE_FIELDS } from './types';

/** Input alias → real column. The app speaks Base44 field names. */
const COLUMN_ALIAS: Record<string, string> = {
  logo_url: 'logo_path',
  cover_url: 'cover_path',
};

/** Media columns whose stored value is a Storage path (Step 13). */
const MEDIA_PATH_COLS = new Set(['logo_path', 'cover_path']);

/**
 * Row → the shape components already read (Base44 `Venue`):
 *   - `logo_url` / `cover_url` / `photos` are resolved from the `_path` columns
 *     to public Storage URLs (a legacy Base44 CDN URL passes through unchanged)
 *   - `created_date` mirrors `created_at`
 * `owner_id` is not a column; `listVenues({ where: { owner_id } })` stamps it
 * back from the filter, which is the only place the app reads it.
 */
function toAppShape(row: Record<string, unknown> | null): Venue {
  const r = row ?? {};
  return {
    ...r,
    id: String(r.id ?? ''),
    logo_url: toPublicUrl(r.logo_path) ?? toPublicUrl(r.logo_url),
    cover_url: toPublicUrl(r.cover_path) ?? toPublicUrl(r.cover_url),
    photos: toPublicUrlList(r.photos) ?? (r.photos as string[] | undefined),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  } as Venue;
}

/** Business ids the given user is a member of (RLS lets a user read their own). */
async function businessIdsForUser(userId: string): Promise<string[]> {
  const { data, error } = await getSupabase()
    .from('business_members').select('business_id').eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map((r) => r.business_id as string);
}

export async function listVenues(params: ListParams = {}): Promise<Venue[]> {
  const { where = {}, sort, limit } = params;
  const { owner_id: ownerId, ...rest } = where as Record<string, unknown>;

  let q = getSupabase().from('venues').select('*').is('deleted_at', null);

  if (ownerId != null) {
    const bizIds = await businessIdsForUser(String(ownerId));
    if (bizIds.length === 0) return [];
    q = q.in('business_id', bizIds);
  }
  for (const [k, v] of Object.entries(rest)) {
    q = q.eq(COLUMN_ALIAS[k] ?? k, v as never);
  }

  if (sort) {
    const desc = sort.startsWith('-');
    const col = (desc ? sort.slice(1) : sort).replace(/^created_date$/, 'created_at');
    q = q.order(col, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  const rows = (data ?? []).map(toAppShape);
  return ownerId != null ? rows.map((v) => ({ ...v, owner_id: String(ownerId) })) : rows;
}

export async function getVenue(id: string): Promise<Venue> {
  const { data, error } = await getSupabase()
    .from('venues').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Venue not found');
  return toAppShape(data);
}

/**
 * Direct RLS'd update: succeeds for the venue's business owner (descriptive
 * fields) or an admin (incl. `verified` / `featured` — `guard_venues` lets a
 * privileged writer through). A non-owner sees 0 rows; a non-admin owner
 * touching a protected column trips the guard. Nothing here loosens that.
 */
export async function updateVenue(id: string, patch: Partial<Venue>): Promise<Venue> {
  const mapped: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!(VENUE_UPDATE_FIELDS as readonly string[]).includes(k)) continue;
    const col = COLUMN_ALIAS[k] ?? k;
    mapped[col] = col === 'photos'
      ? toStoragePathList(v)
      : MEDIA_PATH_COLS.has(col) ? toStoragePath(v) : v;
  }
  if (Object.keys(mapped).length === 0) {
    throw new Error('updateVenue: no permitted fields in the patch');
  }

  const { data, error } = await getSupabase()
    .from('venues').update(mapped).eq('id', id).select('*').maybeSingle();
  if (error) {
    if (/server-controlled|cannot be reassigned/i.test(error.message)) {
      throw new Error(`updateVenue: ${error.message}`);
    }
    throw error;
  }
  if (!data) throw new Error('updateVenue: not permitted (venue owner or admin only)');
  return toAppShape(data);
}

/**
 * Create a venue. `public.businesses` has no client INSERT policy, so this goes
 * through the `createVenue` Edge Function: it verifies the caller from the
 * bearer token, gets-or-creates a business owned by that caller, then inserts
 * the venue (whitelisted descriptive fields only — `verified` / `featured` /
 * `subscription_tier` / `business_id` / `owner_id` are never accepted).
 */
export async function createVenue(data: Partial<Venue>): Promise<Venue> {
  const { data: res, error } = await getSupabase()
    .functions.invoke<{ venue?: unknown; error?: string }>('createVenue', { body: data });

  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.json();
        if (parsed && typeof parsed.error === 'string') message = parsed.error;
      } catch { /* keep transport message */ }
    }
    throw new Error(message);
  }
  if (res && typeof res.error === 'string') throw new Error(res.error);
  if (!res || !res.venue) throw new Error('createVenue: unexpected response');
  return toAppShape(res.venue as Record<string, unknown>);
}
