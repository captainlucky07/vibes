/**
 * Phase 1 Step 17 — SUBSCRIPTIONS reconciliation. READ-ONLY.
 *
 * Compares the Base44 `{ plans, subscriptions }` export against live Supabase
 * staging (`subscription_plans` + `business_subscriptions` + the migrated
 * user / business / plan-by-code maps). Never writes, never "fixes".
 *
 * `pass = plans.pass && subscriptions.pass`, each `hard === 0`. Skipped /
 * unmappable / unresolved rows are reported but do NOT fail reconciliation.
 */
import {
  mapPlanRow, mapBusinessSubscriptionRow, loadPlanIdByCode,
  PLAN_COLUMNS, SUB_COLUMNS, instantEq, subColEq,
} from './subscriptions.mjs';
import { sameValue } from './profiles.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';

async function reconcilePlans(admin, list) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapPlanRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('subscription_plans').select('*', { count: 'exact', head: true });

  const missingRows = [];
  const fieldMismatches = [];
  let matched = 0;
  for (const plan of plans) {
    const { data: row } = await admin.from('subscription_plans').select('*').eq('code', plan.code).maybeSingle();
    if (!row) { missingRows.push({ legacyId: plan.legacyId, code: plan.code }); continue; }
    matched += 1;
    for (const col of PLAN_COLUMNS) {
      if (!sameValue(row[col], plan.row[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, code: plan.code, field: col, base44: plan.row[col], supabase: row[col] });
      }
    }
  }

  const hard = missingRows.length + fieldMismatches.length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: { unmappable, missingRows, fieldMismatches },
  };
}

async function reconcileBusinessSubscriptions(admin, list, { authIdIndex, planIdByCode }) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapBusinessSubscriptionRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  plans.sort((a, b) => b.createdMs - a.createdMs); // newest first (matches the engine)
  const { count: total } = await admin.from('business_subscriptions').select('*', { count: 'exact', head: true });

  const missingUser = [];       // info
  const missingBusiness = [];    // info
  const missingRows = [];        // info (may be a skipped row)
  const idNotPreserved = [];     // hard
  const planMismatches = [];     // hard
  const fieldMismatches = [];    // hard
  const createdAtMismatches = []; // info
  const seenBusinesses = new Set();
  const duplicatePerBusiness = []; // hard
  let matched = 0;

  for (const plan of plans) {
    const ownerId = authIdIndex.get(String(plan.ownerLegacyId).toLowerCase()) ?? null;
    if (!ownerId) { missingUser.push({ legacyId: plan.legacyId, ref: plan.ownerLegacyId }); continue; }

    const { data: mem } = await admin.from('business_members').select('business_id')
      .eq('user_id', ownerId).eq('role', 'business_owner').limit(1).maybeSingle();
    const businessId = mem?.business_id ?? null;
    if (!businessId) { missingBusiness.push({ legacyId: plan.legacyId, ownerId }); continue; }

    if (seenBusinesses.has(businessId)) continue; // a superseded (older) export row — not a mismatch
    seenBusinesses.add(businessId);

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from('business_subscriptions').select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    } else {
      const { data } = await admin.from('business_subscriptions').select('*')
        .eq('business_id', businessId).order('created_at', { ascending: false }).limit(1).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId, note: 'no subscription in Supabase for the business (never migrated or superseded)' }); continue; }
    matched += 1;

    if (plan.keepUuid && String(row.id).toLowerCase() !== plan.rowId) {
      idNotPreserved.push({ legacyId: plan.legacyId, supabaseId: row.id });
    }
    const expectPlanId = plan.planCode ? (planIdByCode.get(plan.planCode) ?? null) : null;
    if (expectPlanId && String(row.plan_id).toLowerCase() !== String(expectPlanId).toLowerCase()) {
      planMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, expectedCode: plan.planCode, expected: expectPlanId, actual: row.plan_id });
    }
    for (const col of SUB_COLUMNS) {
      if (!subColEq(col, row[col], plan.row[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: plan.row[col], supabase: row[col] });
      }
    }
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at });
    }
  }

  // an actual duplicate: >1 subscription row for the same business
  const { data: allRows } = await admin.from('business_subscriptions').select('id, business_id');
  const byBiz = new Map();
  for (const r of allRows ?? []) {
    const a = byBiz.get(r.business_id) ?? [];
    a.push(r.id);
    byBiz.set(r.business_id, a);
  }
  for (const [businessId, ids] of byBiz) {
    if (ids.length > 1) duplicatePerBusiness.push({ businessId, subscriptionIds: ids });
  }

  const hard = idNotPreserved.length + planMismatches.length + fieldMismatches.length + duplicatePerBusiness.length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: {
      unmappable, missingUser, missingBusiness, missingRows, idNotPreserved,
      planMismatches, fieldMismatches, createdAtMismatches, duplicatePerBusiness,
    },
  };
}

/**
 * @param {object} admin  service-role client
 * @param {{ plans?: object[], subscriptions?: object[] }} exp
 */
export async function reconcileSubscriptions(admin, exp = {}) {
  const authIdIndex = await listAuthIdIndex(admin);
  const planIdByCode = await loadPlanIdByCode(admin);

  const plans = await reconcilePlans(admin, exp.plans);
  const subscriptions = await reconcileBusinessSubscriptions(admin, exp.subscriptions, { authIdIndex, planIdByCode });

  return { pass: plans.pass && subscriptions.pass, plans, subscriptions };
}
