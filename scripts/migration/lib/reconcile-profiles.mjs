/**
 * Phase 1 Step 6 — PROFILES reconciliation. READ-ONLY.
 *
 * Compares the Base44 user export against the live Supabase staging state
 * (auth.users + profiles + user_roles) and returns a structured report. It never
 * writes and never "fixes" anything — every unexplained mismatch is listed.
 */
import { buildProfilePlan, PROFILE_COLUMNS, sameValue } from './profiles.mjs';
import { listAllAuthUsers } from './supabase-admin.mjs';

const FIELD_GROUPS = {
  display_name: ['display_name'],
  status: ['status'],
  city: ['city'],
  avatar: ['avatar_path'],
  verification: ['is_verified', 'verification_type'],
  deactivation: ['deactivation_reason'],
  other_profile_fields: PROFILE_COLUMNS.filter((c) => ![
    'display_name', 'status', 'city', 'avatar_path',
    'is_verified', 'verification_type', 'deactivation_reason',
  ].includes(c)),
};

/**
 * @param {object} admin  service-role client
 * @param {object[]} users  the Base44 export
 */
export async function reconcileProfiles(admin, users) {
  const list = Array.isArray(users) ? users : [];
  const authByEmail = await listAllAuthUsers(admin);

  const plans = [];
  const unmappable = [];
  for (const u of list) {
    const p = buildProfilePlan(u);
    if (p.ok) plans.push(p); else unmappable.push(p);
  }

  // resolve auth ids for the mappable users
  const resolved = plans.map((p) => ({ plan: p, authUser: authByEmail.get(p.email) ?? null }));
  const missingAuthUser = resolved.filter((r) => !r.authUser).map((r) => r.plan.email);
  const withAuth = resolved.filter((r) => r.authUser);
  const ids = withAuth.map((r) => r.authUser.id);

  // profiles for those ids
  const { data: profRows, error: pErr } = await admin
    .from('profiles').select('*')
    .in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  if (pErr) throw pErr;
  const profById = new Map((profRows ?? []).map((r) => [r.id, r]));
  const duplicateProfiles = (profRows ?? []).length - profById.size; // PK ⇒ 0

  // user_roles for those ids
  const { data: roleRows, error: rErr } = await admin
    .from('user_roles').select('user_id, role')
    .in('user_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  if (rErr) throw rErr;
  const rolesByUser = new Map();
  for (const row of roleRows ?? []) {
    if (!rolesByUser.has(row.user_id)) rolesByUser.set(row.user_id, new Set());
    rolesByUser.get(row.user_id).add(row.role);
  }

  // totals
  const { data: allProfCount } = await admin.from('profiles').select('id', { count: 'exact', head: true });
  void allProfCount;
  const { count: totalProfiles } = await admin.from('profiles').select('*', { count: 'exact', head: true });

  const missingProfileIds = [];
  const mismatches = { display_name: [], status: [], city: [], avatar: [], verification: [], deactivation: [], other_profile_fields: [], role: [] };

  for (const { plan, authUser } of withAuth) {
    const row = profById.get(authUser.id);
    if (!row) { missingProfileIds.push({ email: plan.email, authId: authUser.id }); continue; }

    for (const [group, cols] of Object.entries(FIELD_GROUPS)) {
      for (const col of cols) {
        if (!sameValue(row[col], plan.profile[col])) {
          mismatches[group].push({
            email: plan.email, authId: authUser.id, field: col,
            base44: plan.profile[col], supabase: row[col],
          });
        }
      }
    }

    // role reconcile: source role=admin ⇒ user_roles must have 'admin' (only if
    // the operator ran --confirm-admins; a NOT-granted admin is expected, flagged
    // as informational rather than a hard failure)
    const hasAdmin = (rolesByUser.get(authUser.id) ?? new Set()).has('admin');
    if (plan.isAdmin && !hasAdmin) {
      mismatches.role.push({ email: plan.email, authId: authUser.id, note: 'source role=admin, no user_roles grant (expected unless --confirm-admins was used)', severity: 'info' });
    }
    if (!plan.isAdmin && hasAdmin) {
      mismatches.role.push({ email: plan.email, authId: authUser.id, note: 'user_roles has admin but source is not admin', severity: 'error' });
    }
  }

  const hardMismatchCount =
    missingAuthUser.length + missingProfileIds.length + duplicateProfiles +
    mismatches.display_name.length + mismatches.status.length + mismatches.city.length +
    mismatches.avatar.length + mismatches.verification.length + mismatches.deactivation.length +
    mismatches.other_profile_fields.length +
    mismatches.role.filter((m) => m.severity === 'error').length;

  return {
    pass: hardMismatchCount === 0,
    totals: {
      base44UsersInExport: list.length,
      mappableProfiles: plans.length,
      unmappable: unmappable.length,
      totalSupabaseAuthUsers: authByEmail.size,
      totalSupabaseProfiles: totalProfiles ?? (profRows ?? []).length,
      resolvedToAuthUser: withAuth.length,
    },
    discrepancies: {
      unmappable,
      missingAuthUser,          // in export, Step 5 has not migrated them
      missingProfileIds,        // auth user exists, profiles row absent
      duplicateProfiles,        // PK ⇒ always 0
      mismatchedDisplayNames: mismatches.display_name,
      mismatchedStatus: mismatches.status,
      mismatchedCities: mismatches.city,
      avatarMismatches: mismatches.avatar,
      verificationMismatches: mismatches.verification,
      deactivatedUserMismatches: mismatches.deactivation,
      otherProfileFieldMismatches: mismatches.other_profile_fields,
      roleMismatches: mismatches.role,
    },
  };
}
