/**
 * Supabase provider for the Profiles domain (Phase 1 Step 6 / 6b). Selected only
 * when `VITE_BACKEND_profiles=supabase` (staging). Production keeps the flag
 * unset and stays on Base44.
 *
 * Reads and admin writes run as the authenticated user under RLS (0017) and the
 * `guard_profiles` trigger (0015) — this provider relies on those and never
 * weakens them:
 *   - `profiles` SELECT      : `id = auth.uid() or is_admin()`
 *   - `profiles` UPDATE      : `is_admin()` only — a normal user's self-edit and
 *                              self-deactivation go through the Edge Functions
 *                              `updateMyProfile` / `deactivateMyAccount`
 *                              (Phase 1 Step 6b), which whitelist fields and
 *                              write via the service role server-side
 *   - status/coin_balance/is_verified : blocked unless privileged writer
 *   - `user_roles`           : no client write policy at all
 *
 * The browser only ever holds the anon key + the user's session. The
 * service-role key lives only in the Edge Function environment.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import { toPublicUrl } from '../storage/supabase';
import {
  type Profile, type UserStatus,
  SELF_EDITABLE_FIELDS, ALLOWED_PRIMARY_ROLE,
} from './types';

const ALLOWED_STATUS = new Set(['active', 'suspended', 'banned', 'deactivated']);

/**
 * Row → the shape the app already reads:
 *   - `avatar_url` is resolved from the `avatar_path` column to a public Storage
 *     URL (a legacy Base44 CDN URL passes through unchanged)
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
    avatar_url: toPublicUrl(r.avatar_path) ?? toPublicUrl(r.avatar_url),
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
 * Call one of the profile-mutation Edge Functions and unwrap it. On an HTTP
 * error, surface the function's own JSON `error` message (e.g. "Unauthorized",
 * "No permitted fields to update") rather than a generic transport error.
 */
async function invokeProfileFn(
  name: 'updateMyProfile' | 'deactivateMyAccount',
  body: Record<string, unknown>,
): Promise<Profile> {
  const { data, error } = await getSupabase().functions.invoke<{ user?: unknown; error?: string }>(
    name,
    { body },
  );

  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.json();
        if (parsed && typeof parsed.error === 'string') message = parsed.error;
      } catch {
        /* keep the transport message */
      }
    }
    throw new Error(message);
  }
  if (data && typeof data.error === 'string') throw new Error(data.error);
  if (!data || !data.user) throw new Error(`${name}: unexpected response`);
  return toAppShape(data.user as Record<string, unknown>);
}

/**
 * Self-edit your own profile — via the `updateMyProfile` Edge Function
 * (Phase 1 Step 6b). `profiles` UPDATE is admin-only at the RLS layer, so a
 * normal user's self-edit is done server-side by the function (service role,
 * whitelisted fields, caller resolved from the verified token). Mirrors
 * `functions/updateMyProfile.js`.
 *
 * The allow-list below is applied client-side too — defence in depth; the Edge
 * Function re-applies it authoritatively and is the security boundary.
 */
export async function updateMyProfile(patch: Record<string, unknown>): Promise<Profile> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!SELF_EDITABLE_FIELDS.includes(k as (typeof SELF_EDITABLE_FIELDS)[number])) continue;
    if (k === 'primary_role' && !ALLOWED_PRIMARY_ROLE.includes(v as (typeof ALLOWED_PRIMARY_ROLE)[number])) {
      continue;
    }
    safe[k] = v;
  }
  if (Object.keys(safe).length === 0) {
    throw new Error('No permitted fields to update');
  }
  return invokeProfileFn('updateMyProfile', safe);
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
 * Self soft-deactivation (status → 'deactivated') — via the `deactivateMyAccount`
 * Edge Function (Phase 1 Step 6b). `status` is server-controlled
 * (`guard_profiles`), so the write happens server-side against the caller's own
 * row only. Mirrors `functions/deactivateMyAccount.js`.
 */
export async function deactivateMyAccount(reason?: string): Promise<Profile> {
  return invokeProfileFn('deactivateMyAccount', { reason: reason ?? '' });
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
