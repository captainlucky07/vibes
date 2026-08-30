/**
 * Post-migration reconciliation. Read-only. Compares the export against the
 * live Supabase state and returns a pass/fail report.
 */
import { MIGRATION_VERSION } from './mapping.mjs';
import { OPENING_BALANCE_REF_TYPE } from './migrate.mjs';
import { listAllAuthUsers } from './supabase-admin.mjs';

export async function reconcile(admin, analysis, plans) {
  const authByEmail = await listAllAuthUsers(admin);

  // migrated auth users (carry our marker)
  const migratedAuth = [...authByEmail.values()].filter(
    (u) => u.app_metadata?.migration_version === MIGRATION_VERSION,
  );

  const expectedEmails = new Set(plans.map((p) => p.email));
  const missing = [...expectedEmails].filter((e) => !authByEmail.has(e));
  const confirmedExpected = plans.filter((p) => p.emailConfirm).length;

  // confirmation-state reconcile
  let confirmedActual = 0;
  let confirmMismatch = 0;
  for (const p of plans) {
    const u = authByEmail.get(p.email);
    if (!u) continue;
    const isConfirmed = Boolean(u.email_confirmed_at);
    if (isConfirmed) confirmedActual += 1;
    if (isConfirmed !== p.emailConfirm) confirmMismatch += 1;
  }

  const ids = migratedAuth.map((u) => u.id);

  // profiles: exactly one per migrated auth user, no orphans/dupes
  const { data: profs, error: pErr } = await admin
    .from('profiles')
    .select('id')
    .in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  if (pErr) throw pErr;
  const profileIds = new Set((profs ?? []).map((r) => r.id));
  const profilesMissing = ids.filter((id) => !profileIds.has(id));
  const duplicateProfiles = (profs ?? []).length - profileIds.size; // PK => always 0, asserted anyway

  // opening ledger: at most one migration row per user; coins reconcile
  const { data: ledger, error: lErr } = await admin
    .from('reward_ledger')
    .select('user_id, delta, ref_type')
    .eq('ref_type', OPENING_BALANCE_REF_TYPE);
  if (lErr) throw lErr;
  const ledgerByUser = new Map();
  for (const row of ledger ?? []) {
    ledgerByUser.set(row.user_id, (ledgerByUser.get(row.user_id) ?? 0) + 1);
  }
  const duplicateLedger = [...ledgerByUser.entries()].filter(([, n]) => n > 1);
  const openingCoinsActual = (ledger ?? []).reduce((s, r) => s + Number(r.delta), 0);

  // profiles.coin_balance sum for migrated users
  const { data: balRows } = await admin
    .from('profiles')
    .select('coin_balance')
    .in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  const profileCoinSum = (balRows ?? []).reduce((s, r) => s + Number(r.coin_balance), 0);

  const checks = {
    exported_equals_expected:
      analysis.mappableUserCount === analysis.expectedSupabaseUserCount + analysis.duplicateEmails.reduce((s, d) => s + (d.count - 1), 0),
    all_expected_users_present: missing.length === 0,
    migrated_auth_count_matches: migratedAuth.length >= expectedEmails.size - analysis.invalidEmail.length && migratedAuth.length <= authByEmail.size,
    profiles_one_per_user: profilesMissing.length === 0 && duplicateProfiles === 0,
    no_duplicate_opening_ledger: duplicateLedger.length === 0,
    opening_coins_reconcile: openingCoinsActual === analysis.totalOpeningCoins,
    profile_coin_sum_reconcile: profileCoinSum === analysis.totalOpeningCoins,
    email_confirmation_reconcile: confirmMismatch === 0,
  };

  return {
    pass: Object.values(checks).every(Boolean),
    checks,
    detail: {
      base44UserCount: analysis.base44UserCount,
      mappableUserCount: analysis.mappableUserCount,
      migratedAuthUsers: migratedAuth.length,
      totalAuthUsers: authByEmail.size,
      profilesForMigrated: profileIds.size,
      missingAuthUsers: missing,
      profilesMissing,
      duplicateProfiles,
      duplicateLedgerUsers: duplicateLedger.map(([u]) => u),
      openingCoinsExpected: analysis.totalOpeningCoins,
      openingCoinsActual,
      profileCoinSum,
      confirmedExpected,
      confirmedActual,
      confirmMismatch,
    },
  };
}
