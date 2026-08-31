/**
 * Phase 1 Step 12 — CHECK-INS + REWARDS reconciliation. READ-ONLY.
 *
 * CHECK-INS are migrated (historical facts). REWARDS are NOT: Step 5 already
 * migrated the full coin balance as ONE opening `reward_ledger` row per user
 * (`ref_type = 'migration:opening_balance'`, `delta = coin_balance`). Migrating
 * the Base44 `RewardTransaction` history on top would DOUBLE-COUNT.
 *
 * So the rewards side is a set of INVARIANT CHECKS, never a write, scoped to the
 * users this run migrated check-ins for:
 *   - `profiles.coin_balance == sum(reward_ledger.delta)` — the mirror is exact;
 *     this is the displayed value, so a mismatch is a hard failure.
 *   - `profiles.coin_balance == latest reward_ledger.balance_after` — advisory:
 *     the per-row snapshot can skew under concurrent cross-venue check-ins
 *     (`awardCheckInCoins` recomputes the balance from `sum(delta)`), which is
 *     harmless and not something a data migration caused or can fix. Reported,
 *     never pass-blocking.
 *   - if the Base44 `RewardTransaction` export is supplied:
 *     `sum(base44 deltas for the user) == the opening-balance row's delta`
 *     (Step 5's snapshot captured the whole history) — else `severity: 'info'`.
 *
 * Never writes, never "fixes". `skipped` check-ins (unresolved FK) are reported
 * but do not fail reconciliation.
 */
import { mapCheckInRow, CHECKIN_COLUMNS, instantEq } from './checkins.mjs';
import { sameValue } from './profiles.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';
import { loadVenueIds } from './events.mjs';
import { loadEventIds } from './artists.mjs';

const OPENING_BALANCE_REF_TYPE = 'migration:opening_balance';

async function reconcileCheckIns(admin, list, ctx) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapCheckInRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('check_ins').select('*', { count: 'exact', head: true });

  const fieldMismatches = [];
  const relationshipMismatches = [];
  const createdAtMismatches = [];
  const missingParent = [];
  const missingRows = [];
  let matched = 0;

  for (const plan of plans) {
    const userId = ctx.authIdIndex.get(String(plan.userLegacyId).toLowerCase()) ?? null;
    if (!userId) { missingParent.push({ legacyId: plan.legacyId, kind: 'user', ref: plan.userLegacyId }); continue; }
    const venueId = ctx.venueIds.has(String(plan.venueLegacyId).toLowerCase())
      ? String(plan.venueLegacyId).toLowerCase() : null;
    if (!venueId) { missingParent.push({ legacyId: plan.legacyId, kind: 'venue', ref: plan.venueLegacyId }); continue; }
    const expectEvent = plan.eventLegacyId && ctx.eventIds.has(String(plan.eventLegacyId).toLowerCase())
      ? String(plan.eventLegacyId).toLowerCase() : null;

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from('check_ins').select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    }
    if (!row) {
      let q = admin.from('check_ins').select('*').eq('user_id', userId).eq('venue_id', venueId);
      if (plan.createdAt) q = q.eq('created_at', plan.createdAt);
      const { data } = await q.limit(1).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId }); continue; }
    matched += 1;

    for (const col of CHECKIN_COLUMNS) {
      // coins_awarded may have been zeroed by the daily-reward dedup — allow that
      if (col === 'coins_awarded' && plan.row.coins_awarded > 0 && row.coins_awarded === 0) continue;
      if (!sameValue(row[col], plan.row[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: plan.row[col], supabase: row[col] });
      }
    }
    if (String(row.user_id).toLowerCase() !== userId
      || String(row.venue_id).toLowerCase() !== venueId
      || (row.event_id ? String(row.event_id).toLowerCase() : null) !== expectEvent) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id,
        expected: { userId, venueId, eventId: expectEvent },
        actual: { user_id: row.user_id, venue_id: row.venue_id, event_id: row.event_id },
        severity: plan.eventLegacyId && !expectEvent ? 'info' : 'error',
      });
    }
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at });
    }
  }

  const hard = missingRows.length + fieldMismatches.length + createdAtMismatches.length
    + relationshipMismatches.filter((m) => m.severity === 'error').length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: { unmappable, missingParent, missingRows, fieldMismatches, relationshipMismatches, createdAtMismatches },
  };
}

/**
 * Rewards: invariant checks only, never a write.
 *
 * `rewardsExport` (Base44 RewardTransaction[]) is optional. `scopeUserIds`, when
 * given, limits the walk to those auth ids — a migration run reconciles the
 * users whose check-ins it migrated, not every pre-existing ledger holder
 * (a stale `balance_after` snapshot on an unrelated user is not this run's
 * concern). Pass null / empty to audit the whole `reward_ledger` table.
 */
async function reconcileRewards(admin, rewardsExport, authIdIndex, scopeUserIds = null) {
  // sum(delta) per user from the Base44 export, keyed by resolved auth id
  const base44SumByUser = new Map();
  let base44Rows = 0;
  for (const r of Array.isArray(rewardsExport) ? rewardsExport : []) {
    base44Rows += 1;
    const uid = authIdIndex.get(String(r?.user_id ?? '').toLowerCase());
    if (!uid) continue;
    const d = Number(r?.delta ?? 0);
    if (Number.isFinite(d)) base44SumByUser.set(uid, (base44SumByUser.get(uid) ?? 0) + d);
  }

  const mirrorMismatches = [];
  const snapshotMismatches = [];
  const historyMismatches = [];
  let usersChecked = 0;

  const scope = scopeUserIds && scopeUserIds.size ? new Set(scopeUserIds) : null;
  const seen = new Set();
  if (scope) {
    // only the users this run touched — check each has a ledger row before walking
    for (const userId of scope) {
      const { count } = await admin.from('reward_ledger')
        .select('*', { count: 'exact', head: true }).eq('user_id', userId);
      if (count && count > 0) seen.add(userId);
    }
  } else {
    // audit mode — walk every profile that has a ledger row
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from('reward_ledger')
        .select('user_id, delta, balance_after, created_at, ref_type')
        .order('created_at', { ascending: true })
        .range(from, from + 999);
      if (error) throw error;
      if (!data || data.length === 0) break;
      for (const r of data) {
        if (seen.has(r.user_id)) continue;
        seen.add(r.user_id);
      }
      if (data.length < 1000) break;
    }
  }

  for (const userId of seen) {
    usersChecked += 1;
    const { data: rows } = await admin.from('reward_ledger')
      .select('delta, balance_after, created_at, ref_type')
      .eq('user_id', userId)
      .order('created_at', { ascending: true });
    const sum = (rows ?? []).reduce((s, r) => s + Number(r.delta ?? 0), 0);
    const latest = (rows ?? [])[rows.length - 1];
    const { data: prof } = await admin.from('profiles').select('coin_balance').eq('id', userId).maybeSingle();
    const balance = Number(prof?.coin_balance ?? 0);

    if (balance !== sum) {
      mirrorMismatches.push({ userId, coin_balance: balance, sum_delta: sum, severity: 'error' });
    }
    if (latest && Number(latest.balance_after) !== balance) {
      snapshotMismatches.push({ userId, coin_balance: balance, latest_balance_after: Number(latest.balance_after), severity: 'error' });
    }
    // Step-5 snapshot vs Base44 history (only for users present in the export)
    const opening = (rows ?? []).find((r) => r.ref_type === OPENING_BALANCE_REF_TYPE);
    if (base44SumByUser.has(userId) && opening) {
      const b44 = base44SumByUser.get(userId);
      if (Number(opening.delta) !== b44) {
        historyMismatches.push({ userId, opening_delta: Number(opening.delta), base44_delta_sum: b44, severity: base44Rows ? 'error' : 'info' });
      }
    }
  }

  // The mirror invariant (`coin_balance == sum(delta)`, the displayed value) is
  // hard. A `balance_after` snapshot skew while the mirror is still exact is the
  // documented, non-exploitable effect of `awardCheckInCoins` recomputing the
  // balance from `sum(delta)` under concurrent cross-venue check-ins — reported,
  // not pass-blocking.
  const hard = mirrorMismatches.length
    + historyMismatches.filter((m) => m.severity === 'error').length;
  return {
    pass: hard === 0,
    totals: { base44RewardRows: base44Rows, usersWithLedger: usersChecked, historyCheckedFor: base44SumByUser.size },
    discrepancies: { mirrorMismatches, snapshotMismatches, historyMismatches },
  };
}

/**
 * @param {object} admin
 * @param {{ checkIns?: object[], rewards?: object[] }} exp
 */
export async function reconcileEngagement(admin, exp = {}) {
  const authIdIndex = await listAuthIdIndex(admin);
  const venueIds = await loadVenueIds(admin);
  const eventIds = await loadEventIds(admin);

  // the users this run touched: check-in subjects + anyone named in the rewards
  // export. reward invariants are scoped to them (not the whole ledger table).
  const scopeUserIds = new Set();
  for (const src of Array.isArray(exp.checkIns) ? exp.checkIns : []) {
    const uid = authIdIndex.get(String(src?.user_id ?? '').toLowerCase());
    if (uid) scopeUserIds.add(uid);
  }
  for (const src of Array.isArray(exp.rewards) ? exp.rewards : []) {
    const uid = authIdIndex.get(String(src?.user_id ?? '').toLowerCase());
    if (uid) scopeUserIds.add(uid);
  }

  const checkIns = await reconcileCheckIns(admin, exp.checkIns, { authIdIndex, venueIds, eventIds });
  const rewards = await reconcileRewards(admin, exp.rewards, authIdIndex, scopeUserIds);

  return { pass: checkIns.pass && rewards.pass, checkIns, rewards };
}
