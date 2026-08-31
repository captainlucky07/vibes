/**
 * Supabase provider for the Artists domain (Phase 1 Step 9) — Artist,
 * PromoterProfile, StaffProfile. Selected only when
 * `VITE_BACKEND_artists=supabase` (staging). Production keeps the flag unset and
 * stays on Base44. `artists/base44.ts` is unchanged and remains the fallback.
 *
 * Security model — relied on, never weakened:
 *   - `artists_select` / `promoter_profiles_select` / `staff_profiles_select`
 *     (0017): `using (true)` — public read.
 *   - `*_insert` (0017): `with check (user_id = auth.uid())`. The provider
 *     stamps `user_id` from the verified session — a client-supplied `user_id`
 *     is never used as the value.
 *   - `*_update` (0017): `user_id = auth.uid() OR is_admin()`. Owner self-edit
 *     and admin override both work directly; a non-owner sees 0 rows.
 *   - `guard_pro_verification` (0015): a non-privileged writer may only move
 *     `verification_status` `none|rejected → pending`; an admin / the service
 *     role may set any value. The provider forwards `verification_status`
 *     unchanged and lets the guard decide.
 *   - `guard_staff_assoc` (0015): a staff member may only set
 *     `association_status` to `pending` / `none`; `approved_by` / `approved_at`
 *     are server-only. Approval goes through the `respondStaffAssociation` Edge
 *     Function (verified caller = admin or the venue's business owner).
 *
 * Schema-gap compatibility (Step 9 audit — no schema change):
 *   - `verified` is derived on read (`verification_status === 'verified'`); it
 *     is never written (no column).
 *   - `Artist.verification_type` / `Artist.account_status` /
 *     `PromoterProfile.photo_url` have no column — dropped on write, absent on
 *     read. See types.ts and the Step 9 report.
 *   - `StaffProfile.venue_name` is embedded from `venues(name)`.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import { toPublicUrl, toStoragePath } from '../storage/supabase';
import {
  type Artist, type PromoterProfile, type StaffProfile,
  type RespondStaffAssociationAction,
  ARTIST_WRITE_FIELDS, PROMOTER_WRITE_FIELDS, STAFF_WRITE_FIELDS,
} from './types';

// `promoter_profiles.photo_path` exists as of migration 0018 (Step 9 gap #3);
// the shared PROMOTER_WRITE_FIELDS list predates it, so the provider adds
// `photo_url` here rather than editing the cross-module type file.
const PROMOTER_WRITE = [...PROMOTER_WRITE_FIELDS, 'photo_url'] as const;

/** Media columns whose stored value is a Storage path (Step 13). */
const MEDIA_PATH_COLS = new Set(['photo_path', 'cover_path']);

/* -------------------------------------------------------------------------- */
/*  helpers                                                                    */
/* -------------------------------------------------------------------------- */

/** app field name → real column. The app speaks Base44 field names. */
const COLUMN_ALIAS: Record<string, string> = {
  photo_url: 'photo_path',
  cover_url: 'cover_path',
};

/** Sort token (`-created_date`, `-follower_count`) → an `.order()` column. */
function orderColumn(token: string): { col: string; ascending: boolean } {
  const ascending = !token.startsWith('-');
  const raw = ascending ? token : token.slice(1);
  const col = raw === 'created_date' ? 'created_at' : raw;
  return { col, ascending };
}

/** `verified` was a Base44 boolean; Supabase keeps only `verification_status`. */
const isVerified = (r: Record<string, unknown>): boolean => r.verification_status === 'verified';

/** empty string → null for a uuid column (the UI clears `venue_id` with `''`). */
const uuidOrNull = (v: unknown): unknown => (v === '' ? null : v);

function applyWhere<Q extends { eq(c: string, v: never): Q; is(c: string, v: null): Q }>(
  q: Q, where: Record<string, unknown>,
): Q {
  let out = q;
  for (const [k, v] of Object.entries(where)) {
    const col = COLUMN_ALIAS[k] ?? k;
    if ((col === 'venue_id') && (v == null || v === '')) out = out.is(col, null);
    else out = out.eq(col, v as never);
  }
  return out;
}

function whitelist(
  patch: Record<string, unknown>, allowed: readonly string[], forCreate = false,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!allowed.includes(k)) continue;
    if (forCreate && CREATE_DROP.has(k)) continue;
    const col = COLUMN_ALIAS[k] ?? k;
    out[col] = col === 'venue_id'
      ? uuidOrNull(v)
      : MEDIA_PATH_COLS.has(col) ? toStoragePath(v) : v;
  }
  return out;
}

/** The verified session user id — used as the value of `user_id` on INSERT. */
async function sessionUserId(): Promise<string> {
  const { data, error } = await getSupabase().auth.getUser();
  if (error || !data.user?.id) throw new Error('Not signed in');
  return data.user.id;
}

/**
 * `verification_status` / `association_status` are server-controlled. The guard
 * triggers (guard_pro_verification / guard_staff_assoc) are BEFORE UPDATE only,
 * so a direct INSERT is not blocked at the DB layer (this is also true on
 * Base44 — see the Step 9 report). The provider therefore never forwards them on
 * CREATE: a new row always takes the `'none'` schema default. On UPDATE the
 * guard enforces the allowed transition.
 */
const CREATE_DROP = new Set(['verification_status', 'association_status']);

/** Translate a PostgREST guard-trigger error into a readable provider error. */
function rethrow(prefix: string, error: { message: string }): never {
  if (/transition not permitted|server-controlled|is set by the venue/i.test(error.message)) {
    throw new Error(`${prefix}: ${error.message}`);
  }
  throw error;
}

/* -------------------------------------------------------------------------- */
/*  shape mapping (row → the Base44 entity the components read)                */
/* -------------------------------------------------------------------------- */

function toArtist(row: Record<string, unknown> | null): Artist {
  const r = row ?? {};
  return {
    ...r,
    id: String(r.id ?? ''),
    photo_url: toPublicUrl(r.photo_path) ?? toPublicUrl(r.photo_url),
    cover_url: toPublicUrl(r.cover_path) ?? toPublicUrl(r.cover_url),
    verified: isVerified(r),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  } as Artist;
}

function toPromoter(row: Record<string, unknown> | null): PromoterProfile {
  const r = row ?? {};
  return {
    ...r,
    id: String(r.id ?? ''),
    photo_url: toPublicUrl(r.photo_path) ?? toPublicUrl(r.photo_url),
    verified: isVerified(r),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  } as PromoterProfile;
}

function toStaff(row: Record<string, unknown> | null): StaffProfile {
  const r = row ?? {};
  const venue = r.venues as { name?: string } | null | undefined;
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    photo_url: toPublicUrl(r.photo_path) ?? toPublicUrl(r.photo_url),
    verified: isVerified(r),
    venue_name: venue?.name ?? (r.venue_name as string | undefined),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.venues;
  return out as StaffProfile;
}

/* -------------------------------------------------------------------------- */
/*  Artist                                                                     */
/* -------------------------------------------------------------------------- */

export async function listArtists(params: ListParams = {}): Promise<Artist[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('artists').select('*');
  q = applyWhere(q, where as Record<string, unknown>);
  if (sort) { const { col, ascending } = orderColumn(sort); q = q.order(col, { ascending }); }
  if (limit) q = q.limit(limit);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toArtist);
}

export async function getArtist(id: string): Promise<Artist> {
  const { data, error } = await getSupabase().from('artists').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Artist not found');
  return toArtist(data);
}

export async function createArtist(data: Partial<Artist>): Promise<Artist> {
  const row = whitelist(data as Record<string, unknown>, ARTIST_WRITE_FIELDS, true);
  row.user_id = await sessionUserId();
  const { data: created, error } = await getSupabase()
    .from('artists').insert(row).select('*').single();
  if (error) throw error;
  return toArtist(created);
}

export async function updateArtist(id: string, patch: Partial<Artist>): Promise<Artist> {
  const row = whitelist(patch as Record<string, unknown>, ARTIST_WRITE_FIELDS);
  if (Object.keys(row).length === 0) throw new Error('updateArtist: no permitted fields in the patch');
  const { data, error } = await getSupabase()
    .from('artists').update(row).eq('id', id).select('*').maybeSingle();
  if (error) rethrow('updateArtist', error);
  if (!data) throw new Error('updateArtist: not permitted (owner or admin only)');
  return toArtist(data);
}

/* -------------------------------------------------------------------------- */
/*  PromoterProfile                                                            */
/* -------------------------------------------------------------------------- */

export async function listPromoterProfiles(params: ListParams = {}): Promise<PromoterProfile[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('promoter_profiles').select('*');
  q = applyWhere(q, where as Record<string, unknown>);
  if (sort) { const { col, ascending } = orderColumn(sort); q = q.order(col, { ascending }); }
  if (limit) q = q.limit(limit);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toPromoter);
}

export async function createPromoterProfile(data: Partial<PromoterProfile>): Promise<PromoterProfile> {
  const row = whitelist(data as Record<string, unknown>, PROMOTER_WRITE, true);
  row.user_id = await sessionUserId();
  const { data: created, error } = await getSupabase()
    .from('promoter_profiles').insert(row).select('*').single();
  if (error) throw error;
  return toPromoter(created);
}

export async function updatePromoterProfile(
  id: string, patch: Partial<PromoterProfile>,
): Promise<PromoterProfile> {
  const row = whitelist(patch as Record<string, unknown>, PROMOTER_WRITE);
  if (Object.keys(row).length === 0) {
    throw new Error('updatePromoterProfile: no permitted fields in the patch');
  }
  const { data, error } = await getSupabase()
    .from('promoter_profiles').update(row).eq('id', id).select('*').maybeSingle();
  if (error) rethrow('updatePromoterProfile', error);
  if (!data) throw new Error('updatePromoterProfile: not permitted (owner or admin only)');
  return toPromoter(data);
}

/* -------------------------------------------------------------------------- */
/*  StaffProfile                                                               */
/* -------------------------------------------------------------------------- */

const STAFF_SELECT = '*, venues(name)';

export async function listStaffProfiles(params: ListParams = {}): Promise<StaffProfile[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('staff_profiles').select(STAFF_SELECT);
  q = applyWhere(q, where as Record<string, unknown>);
  if (sort) { const { col, ascending } = orderColumn(sort); q = q.order(col, { ascending }); }
  if (limit) q = q.limit(limit);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toStaff);
}

export async function createStaffProfile(data: Partial<StaffProfile>): Promise<StaffProfile> {
  const row = whitelist(data as Record<string, unknown>, STAFF_WRITE_FIELDS, true);
  row.user_id = await sessionUserId();
  const { data: created, error } = await getSupabase()
    .from('staff_profiles').insert(row).select(STAFF_SELECT).single();
  if (error) rethrow('createStaffProfile', error);
  return toStaff(created);
}

export async function updateStaffProfile(
  id: string, patch: Partial<StaffProfile>,
): Promise<StaffProfile> {
  const row = whitelist(patch as Record<string, unknown>, STAFF_WRITE_FIELDS);
  if (Object.keys(row).length === 0) {
    throw new Error('updateStaffProfile: no permitted fields in the patch');
  }
  const { data, error } = await getSupabase()
    .from('staff_profiles').update(row).eq('id', id).select(STAFF_SELECT).maybeSingle();
  if (error) rethrow('updateStaffProfile', error);
  if (!data) {
    throw new Error('updateStaffProfile: not permitted (the staff member or an admin only)');
  }
  return toStaff(data);
}

/**
 * A venue's business owner (or an admin) approves / rejects a staff → venue
 * association. `staff_profiles` UPDATE is `user_id = auth.uid() OR is_admin()`
 * at the RLS layer and `guard_staff_assoc` blocks the approval fields, so the
 * venue owner cannot do this directly — it goes through the Edge Function
 * (verified caller, service role). Mirrors `functions/respondStaffAssociation.js`.
 */
export async function respondStaffAssociation(
  args: { staffProfileId: string; action: RespondStaffAssociationAction },
): Promise<{ staff: StaffProfile }> {
  const { data: res, error } = await getSupabase()
    .functions.invoke<{ staff?: unknown; error?: string }>('respondStaffAssociation', {
      body: { staff_profile_id: args.staffProfileId, action: args.action },
    });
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
  if (!res || !res.staff) throw new Error('respondStaffAssociation: unexpected response');
  return { staff: toStaff(res.staff as Record<string, unknown>) };
}
