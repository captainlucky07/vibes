/**
 * The migration engine: takes a mapped plan (from mapping.mjs) + an admin client
 * and idempotently lands it in Supabase — auth user, profile, opening-balance
 * ledger row, and (opt-in) a platform-admin grant.
 *
 * Idempotency:
 *   - auth user: keyed by email. Existing user with
 *     app_metadata.migration_version === MIGRATION_VERSION → SKIP entirely.
 *     Existing user without the marker → RESUME (finish profile/coins/marker).
 *   - profile: the row already exists (handle_new_user trigger). We UPDATE it,
 *     and set fields from the plan; re-running writes the same values.
 *   - opening balance: a second guard — only inserted when no
 *     reward_ledger row with ref_type 'migration:opening_balance' exists for
 *     that user. reward_ledger is append-only, so this can only ever add.
 *
 * Nothing here runs in a browser. The service role bypasses RLS (that is the
 * point — profiles/user_roles/reward_ledger have no client write policy).
 */
import { MIGRATION_VERSION } from './mapping.mjs';

export const OPENING_BALANCE_REF_TYPE = 'migration:opening_balance';

/**
 * @param {object} admin  service-role Supabase client
 * @param {object} plan    a `mapUser(...).plan`
 * @param {{ apply: boolean, confirmAdmins: boolean, existingByEmail: Map }} opts
 * @returns {Promise<{ email, action, authId, legacyId, generatedUuid, coins, adminGranted, notes: string[] }>}
 */
export async function migrateOne(admin, plan, { apply, confirmAdmins, existingByEmail }) {
  const notes = [];
  const existing = existingByEmail.get(plan.email);

  // ---- 1. auth user -------------------------------------------------------
  let authUser = existing ?? null;
  let action = 'created';
  let generatedUuid = false;

  if (existing) {
    const marked = existing.app_metadata?.migration_version === MIGRATION_VERSION;
    if (marked) {
      return {
        email: plan.email, action: 'skipped(already-migrated)',
        authId: existing.id, legacyId: plan.legacyId, generatedUuid: false,
        coins: 0, adminGranted: false, notes: ['app_metadata.migration_version already set'],
      };
    }
    action = 'resumed';
    notes.push('auth user existed without the migration marker — resuming');
  } else if (apply) {
    const createReq = {
      email: plan.email,
      email_confirm: plan.emailConfirm,
      app_metadata: plan.appMetadata,
      user_metadata: plan.userMetadata,
      // NO password — migrated users have no usable password until "Set your
      // new password". Base44 hashes are never copied or fabricated.
    };
    if (plan.authId) createReq.id = plan.authId;
    const { data, error } = await admin.auth.admin.createUser(createReq);
    if (error) throw new Error(`createUser(${plan.email}): ${error.message}`);
    authUser = data.user;
    generatedUuid = !plan.authId;
    if (generatedUuid) notes.push(`legacy id ${plan.legacyId} is not a UUID → generated ${authUser.id}`);
  } else {
    // dry-run
    return {
      email: plan.email, action: 'would-create',
      authId: plan.authId, legacyId: plan.legacyId, generatedUuid: !plan.authId,
      coins: plan.openingCoins, adminGranted: plan.isAdmin && confirmAdmins, notes,
    };
  }

  const authId = authUser.id;

  // ---- 2. profile (UPDATE the trigger-created row) -----------------------
  if (apply) {
    // make sure the trigger row is there (it is, synchronously, but be safe)
    const { error: upErr } = await admin
      .from('profiles')
      .update({ ...plan.profile })
      .eq('id', authId);
    if (upErr) throw new Error(`profiles.update(${plan.email}): ${upErr.message}`);
  }

  // ---- 3. opening coin balance ----------------------------------------
  let coins = 0;
  if (plan.openingCoins > 0) {
    const { data: existingLedger, error: qErr } = await admin
      .from('reward_ledger')
      .select('id')
      .eq('user_id', authId)
      .eq('ref_type', OPENING_BALANCE_REF_TYPE)
      .limit(1);
    if (qErr) throw new Error(`reward_ledger.select(${plan.email}): ${qErr.message}`);

    if (existingLedger?.length) {
      notes.push('opening-balance ledger row already present — not re-adding');
    } else if (apply) {
      const { error: insErr } = await admin.from('reward_ledger').insert({
        user_id: authId,
        delta: plan.openingCoins,
        reason: 'adjustment',
        ref_type: OPENING_BALANCE_REF_TYPE,
        ref_id: plan.keepUuid ? plan.legacyId : null,
        balance_after: plan.openingCoins,
      });
      if (insErr) throw new Error(`reward_ledger.insert(${plan.email}): ${insErr.message}`);
      const { error: balErr } = await admin
        .from('profiles')
        .update({ coin_balance: plan.openingCoins })
        .eq('id', authId);
      if (balErr) throw new Error(`profiles.coin_balance(${plan.email}): ${balErr.message}`);
      coins = plan.openingCoins;
    }
  }

  // ---- 4. platform admin (opt-in only) ---------------------------------
  let adminGranted = false;
  if (plan.isAdmin) {
    if (!confirmAdmins) {
      notes.push('source role=admin — NOT granting (pass --confirm-admins to grant)');
    } else if (apply) {
      const { error: rErr } = await admin
        .from('user_roles')
        .upsert({ user_id: authId, role: 'admin' }, { onConflict: 'user_id,role', ignoreDuplicates: true });
      if (rErr) throw new Error(`user_roles.insert(${plan.email}): ${rErr.message}`);
      adminGranted = true;
    }
  }

  // ---- 5. mark done --------------------------------------------------
  if (apply && action === 'resumed') {
    const { error: mErr } = await admin.auth.admin.updateUserById(authId, {
      app_metadata: { ...authUser.app_metadata, ...plan.appMetadata },
    });
    if (mErr) throw new Error(`updateUserById marker(${plan.email}): ${mErr.message}`);
  }

  return { email: plan.email, action, authId, legacyId: plan.legacyId, generatedUuid, coins, adminGranted, notes };
}
