/**
 * Supabase provider for the Profiles domain (Phase 1 Step 6). Selected only when
 * `VITE_BACKEND_profiles=supabase` (staging). Production keeps the flag unset and
 * stays on Base44.
 *
 * Reads and admin writes run as the authenticated user under RLS (0017) and the
 * `guard_profiles` trigger (0015) — this provider relies on those and never
 * weakens them:
 *   - `profiles` SELECT      : `id = auth.uid() or is_admin()`
 *   - `profiles` UPDATE      : `is_admin()` only (self-edit goes through a
 *                              server function — see the note on updateMyProfile)
 *   - status/coin_balance/is_verified : blocked unless privileged writer
 *   - `user_roles`           : no client write policy at all
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import {
  type Profile, type UserStatus,
  SELF_EDITABLE_FIELDS, ALLOWED_PRIMARY_ROLE, PROTECTED_FIELDS,
} from './types';

const ALLOWED_STATUS = new Set(['active', 'suspended', 'banned', 'deactivated']);

/**
 * Row → the shape the app already reads:
 *   - `avatar_url` mirrors the `avatar_path` column (Step 5 compat, until storage)
 *   - `created_date` mirrors `created_at` (Base44 emits `created_date`)
 *   - `role` / `roles` come from an embedded `user_roles(role)` when present —
 *     `profiles` has no role column (platform authority lives only in user_roles)
 */
function toAppShape(row: Record<string, unknown> | null): Profile {
  const r = row ?? {};
  const roleRows = Array.isArray(r.user_roles) ? (r.user_roles as { role: string }[]) : [];
  const roles = roleRows.map((x) => x.role).filter(Boolean);
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    avatar_url: (r.avatar_path as string | undefined) ?? (r.avatar_url as string | undefined),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  if (roleRows.length || r.user_roles) {
    out.roles = roles;
    out.role = roles.includes('admin') ? 'admin' : roles.includes('moderator') ? 'moderator' : undefined;
    delete out.user_roles;
  }
  return out as Profile;
}

async function currentUserId(): Promise<string> {
  const { data: { user }, error } = await getSupabase().auth.getUser();
  if (error || !user) throw new Error('Not authenticated');
  return user.id;
}

/**
 * Self-edit your own profile.
 *
 * The `profiles` UPDATE policy is `is_admin()` only — by design (blueprint §5;
 * the Base44 `updateMyProfile` function exists for exactly this reason). So this
 * direct-RLS path succeeds only for an admin editing their own row. The ordinary
 * self-service edit needs the `updateMyProfile` **Edge Function** (blueprint §9),
 * which is not deployed yet — until then this throws a precise error rather than
 * silently no-op. The field whitelist below is still applied first, so a
 * protected column can never even be attempted.
 */
export async function updateMyProfile(patch: Record<string, unknown>): Promise<Profile> {
  const uid = await currentUserId();

  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!SELF_EDITABLE_FIELDS.includes(k as (typeof SELF_EDITABLE_FIELDS)[number])) continue;
    if (PROTECTED_FIELDS.includes(k as (typeof PROTECTED_FIELDS)[number])) continue;
    if (k === 'primary_role' && !ALLOWED_PRIMARY_ROLE.includes(v as (typeof ALLOWED_PRIMARY_ROLE)[number])) continue;
    // app sends avatar_url; the column is avatar_path
    if (k === 'avatar_url') { safe.avatar_path = v; continue; }
    safe[k] = v;
  }
  if (Object.keys(safe).length === 0) {
    throw new Error('updateMyProfile: no permitted fields in the patch');
  }

  const { data, error } = await getSupabase()
    .from('profiles').update(safe).eq('id', uid).select('*').maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new Error(
      'updateMyProfile: the profiles UPDATE policy is admin-only (RLS 0017). ' +
        'Self-service profile edits need the updateMyProfile Edge Function ' +
        '(blueprint §9), which is not deployed. Reads are unaffected.',
    );
  }
  return toAppShape(data);
}

/**
 * Admin: suspend / reactivate a user. Works from an admin session — RLS
 * `profiles_update` and the `guard_profiles` trigger both pass for `is_admin()`.
 * A non-admin caller gets 0 rows → we throw. Mirrors
 * functions/adminSetUserStatus.js (incl. the self-suspend guard).
 */
export async function adminSetUserStatus(userId: string, status: UserStatus): Promise<Profile> {
  if (!userId || !ALLOWED_STATUS.has(status)) throw new Error('adminSetUserStatus: invalid request');
  const uid = await currentUserId();
  if (userId === uid && status !== 'active') {
    throw new Error('adminSetUserStatus: cannot suspend your own account');
  }
  const { data, error } = await getSupabase()
    .from('profiles').update({ status }).eq('id', userId).select('*').maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('adminSetUserStatus: not permitted (admin only)');
  return toAppShape(data);
}

/**
 * Self soft-deactivation (status → 'deactivated'). Like updateMyProfile this
 * mutates a server-controlled column (`guard_profiles` blocks `status`), so it
 * needs the `deactivateMyAccount` Edge Function (blueprint §9). Throws clearly
 * until that exists.
 */
export async function deactivateMyAccount(reason?: string): Promise<Profile> {
  const uid = await currentUserId();
  const { data, error } = await getSupabase()
    .from('profiles')
    .update({ status: 'deactivated', deactivation_reason: (reason ?? '').slice(0, 500) })
    .eq('id', uid).select('*').maybeSingle();
  if (error) {
    throw new Error(
      'deactivateMyAccount: status is server-controlled (guard_profiles / RLS). ' +
        'This needs the deactivateMyAccount Edge Function (blueprint §9), not deployed.',
    );
  }
  if (!data) {
    throw new Error(
      'deactivateMyAccount: not permitted from the client — needs the ' +
        'deactivateMyAccount Edge Function (blueprint §9).',
    );
  }
  return toAppShape(data);
}

/**
 * Admin user directory. RLS `profiles_select` returns every row for an admin and
 * only the caller's own row for a normal user — so this is safe to call from
 * anywhere; a non-admin simply sees a one-row list.
 */
export async function listUsers(params: ListParams = {}): Promise<Profile[]> {
  const { sort, limit } = params;
  // Embed user_roles so the admin directory can show `role` (RLS lets an admin
  // read every user_roles row; a normal caller only ever sees their own).
  // `!user_id` disambiguates — user_roles has two FKs to profiles (user_id,
  // granted_by).
  let q = getSupabase().from('profiles').select('*, user_roles!user_id(role)');

  if (sort) {
    const desc = sort.startsWith('-');
    const col = (desc ? sort.slice(1) : sort).replace(/^created_date$/, 'created_at');
    q = q.order(col, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toAppShape);
}
