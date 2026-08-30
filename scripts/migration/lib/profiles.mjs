/**
 * Phase 1 Step 6 — PROFILES-domain migration.
 *
 * Step 5 already owns `auth.users` (identity, email-confirmed state, passwords,
 * the opening-coin ledger). This module does ONE thing on top of that: land the
 * descriptive Profiles-domain columns of `public.profiles` for users Step 5 has
 * already migrated. It:
 *   - NEVER creates an auth user (missing auth user → skipped + reported)
 *   - NEVER creates a profiles row (the handle_new_user trigger owns creation;
 *     a missing row for an existing auth user is a discrepancy, reported not fixed)
 *   - references the EXISTING migrated `auth.users` id via email match
 *   - is value-idempotent: it writes the deterministic `mapUser` output, so a
 *     re-run computes an empty change set and writes nothing
 *   - leaves `coin_balance` alone — that is Step 5 / the rewards domain
 *
 * The field mapping is NOT duplicated — it reuses `mapUser` from mapping.mjs.
 *
 * Server-only (Node CLI). The service role bypasses RLS, which is the point:
 * `profiles` UPDATE is admin-only for clients (0017) and this is the operator path.
 */
import { mapUser } from './mapping.mjs';

/** Marker recorded on the run summary (not written to the DB — the migration is value-idempotent). */
export const PROFILE_MIGRATION_VERSION = 'phase1-step6-profiles-v1';

/**
 * The `profiles` columns this migration owns. Deliberately excludes:
 *   - `coin_balance`  — Step 5 opening-balance ledger owns it
 *   - `id` / timestamps — server-owned
 *   - platform role   — lives in `user_roles`, gated by --confirm-admins
 */
export const PROFILE_COLUMNS = [
  'display_name', 'username', 'phone', 'date_of_birth', 'city', 'bio',
  'avatar_path', 'music_tastes', 'nightlife_interests', 'budget_preference',
  'lat', 'lng', 'primary_role', 'status', 'is_verified', 'verification_type',
  'deactivation_reason',
];

/** Key-sorted JSON — stable across Postgres jsonb key reordering. */
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/** Deep-ish equality good enough for scalars, string arrays and jsonb objects. */
export function sameValue(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = Array.isArray(a) ? a : [];
    const y = Array.isArray(b) ? b : [];
    return x.length === y.length && x.every((v, i) => v === y[i]);
  }
  // treat null / undefined / '' as equivalent "empty" for text columns
  const empty = (v) => v === null || v === undefined || v === '';
  if (empty(a) && empty(b)) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') return stable(a) === stable(b);
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b);
  return a === b;
}

/**
 * Build the profiles-only plan for one Base44 user record. Pure.
 * @returns {{ ok: true, legacyId, email, keepUuid, authId, profile, isAdmin }
 *          | { ok: false, reason, id, email }}
 */
export function buildProfilePlan(src) {
  const m = mapUser(src);
  if (!m.ok) {
    return { ok: false, reason: m.reason, id: src?.id ?? null, email: src?.email ?? null };
  }
  const { plan } = m;
  const profile = {};
  for (const k of PROFILE_COLUMNS) profile[k] = plan.profile[k];
  return {
    ok: true,
    legacyId: plan.legacyId,
    email: plan.email,
    keepUuid: plan.keepUuid,
    authId: plan.authId, // null when Step 5 generated a fresh UUID — resolve by email
    profile,
    isAdmin: plan.isAdmin,
  };
}

/**
 * Land one profile. Requires the auth user to already exist (Step 5).
 *
 * @param {object} admin  service-role client
 * @param {object} plan   a `buildProfilePlan(...)` result (ok:true)
 * @param {{ apply:boolean, confirmAdmins:boolean, authByEmail:Map }} opts
 * @returns {Promise<{ email, action, authId, legacyId, changed:string[], adminGranted:boolean, notes:string[] }>}
 */
export async function migrateProfileOne(admin, plan, { apply, confirmAdmins, authByEmail }) {
  const notes = [];
  const authUser = authByEmail.get(plan.email);

  if (!authUser) {
    return {
      email: plan.email, action: 'skipped(no-auth-user)', authId: null,
      legacyId: plan.legacyId, changed: [], adminGranted: false,
      notes: ['no auth.users row for this email — run migrate-users.mjs (Step 5) first'],
    };
  }
  const authId = authUser.id;

  // The trigger creates the profiles row when the auth user is created. If it is
  // missing, that is a real discrepancy — report it, do NOT silently create one.
  const { data: current, error: selErr } = await admin
    .from('profiles').select('*').eq('id', authId).maybeSingle();
  if (selErr) throw new Error(`profiles.select(${plan.email}): ${selErr.message}`);
  if (!current) {
    return {
      email: plan.email, action: 'error(profile-row-missing)', authId,
      legacyId: plan.legacyId, changed: [], adminGranted: false,
      notes: ['auth user exists but has no profiles row — NOT created here (handle_new_user owns creation)'],
    };
  }

  const changed = PROFILE_COLUMNS.filter((k) => !sameValue(current[k], plan.profile[k]));

  if (apply && changed.length) {
    const patch = {};
    for (const k of changed) patch[k] = plan.profile[k];
    const { error: upErr } = await admin.from('profiles').update(patch).eq('id', authId);
    if (upErr) throw new Error(`profiles.update(${plan.email}): ${upErr.message}`);
  }

  // platform admin — opt-in only, mirrors Step 5's migrate.mjs
  let adminGranted = false;
  if (plan.isAdmin) {
    if (!confirmAdmins) {
      notes.push('source role=admin — NOT granting (pass --confirm-admins to grant)');
    } else {
      const { data: existingRole } = await admin
        .from('user_roles').select('role').eq('user_id', authId).eq('role', 'admin').maybeSingle();
      if (existingRole) {
        adminGranted = true;
        notes.push('admin grant already present');
      } else if (apply) {
        const { error: rErr } = await admin
          .from('user_roles')
          .upsert({ user_id: authId, role: 'admin' }, { onConflict: 'user_id,role', ignoreDuplicates: true });
        if (rErr) throw new Error(`user_roles.insert(${plan.email}): ${rErr.message}`);
        adminGranted = true;
      }
    }
  }

  const action = !apply
    ? (changed.length ? 'would-update' : 'unchanged')
    : (changed.length ? 'updated' : 'unchanged');

  return { email: plan.email, action, authId, legacyId: plan.legacyId, changed, adminGranted, notes };
}

/**
 * Pre-flight over a whole export — profiles view. No side effects.
 * @param {object[]} users
 */
export function analyzeProfiles(users) {
  const list = Array.isArray(users) ? users : [];
  const unmappable = [];
  const byEmail = new Map();
  const admins = [];
  let mappable = 0;

  for (const u of list) {
    const p = buildProfilePlan(u);
    if (!p.ok) { unmappable.push({ id: p.id, email: p.email, reason: p.reason }); continue; }
    mappable += 1;
    byEmail.set(p.email, (byEmail.get(p.email) ?? 0) + 1);
    if (p.isAdmin) admins.push({ legacyId: p.legacyId, email: p.email });
  }

  const duplicateEmails = [...byEmail.entries()]
    .filter(([, n]) => n > 1).map(([email, count]) => ({ email, count }));

  return {
    base44UserCount: list.length,
    mappableProfileCount: mappable,
    unmappable,
    duplicateEmails,
    adminUsers: admins,
    version: PROFILE_MIGRATION_VERSION,
  };
}
