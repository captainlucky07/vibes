/**
 * Phase 1 Step 18 — PROMOTIONS reconciliation. READ-ONLY.
 *
 * Compares the Base44 `{ products, campaigns }` export against live Supabase
 * staging (`promotion_products` + `campaigns` + the migrated user / business /
 * venue / event / product-by-code maps). Never writes, never "fixes".
 *
 * `pass = products.pass && campaigns.pass`, each `hard === 0`. Skipped /
 * unmappable / unresolved rows are reported but do NOT fail reconciliation.
 */
import {
  mapProductRow, mapCampaignRow, loadProductIdByCode,
  PRODUCT_COLUMNS, CAMPAIGN_COLUMNS, instantEq, campColEq, productColEq,
} from './promotions.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';
import { loadVenueIds } from './events.mjs';
import { loadEventIds } from './artists.mjs';

async function reconcileProducts(admin, list) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapProductRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('promotion_products').select('*', { count: 'exact', head: true });

  const missingRows = [];
  const fieldMismatches = [];
  let matched = 0;
  for (const plan of plans) {
    const { data: row } = await admin.from('promotion_products').select('*').eq('code', plan.code).maybeSingle();
    if (!row) { missingRows.push({ legacyId: plan.legacyId, code: plan.code }); continue; }
    matched += 1;
    for (const col of PRODUCT_COLUMNS) {
      if (!productColEq(col, row[col], plan.row[col])) {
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

async function reconcileCampaigns(admin, list, { authIdIndex, venueIds, eventIds, productIdByCode }) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapCampaignRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('campaigns').select('*', { count: 'exact', head: true });

  const missingUser = [];       // info
  const missingBusiness = [];    // info
  const missingRows = [];        // info (may be a skipped row)
  const idNotPreserved = [];     // hard
  const businessMismatches = []; // hard
  const productMismatches = [];  // hard
  const relationshipMismatches = []; // info (unmigrated FK) / hard (wrong)
  const fieldMismatches = [];    // hard
  const createdAtMismatches = []; // info
  let matched = 0;

  for (const plan of plans) {
    const ownerId = authIdIndex.get(String(plan.ownerLegacyId).toLowerCase()) ?? null;
    if (!ownerId) { missingUser.push({ legacyId: plan.legacyId, ref: plan.ownerLegacyId }); continue; }

    const { data: mem } = await admin.from('business_members').select('business_id')
      .eq('user_id', ownerId).eq('role', 'business_owner').limit(1).maybeSingle();
    const businessId = mem?.business_id ?? null;
    if (!businessId) { missingBusiness.push({ legacyId: plan.legacyId, ownerId }); continue; }

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from('campaigns').select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    } else {
      let q = admin.from('campaigns').select('*').eq('business_id', businessId).eq('campaign_type', plan.row.campaign_type);
      if (plan.createdAt) q = q.eq('created_at', plan.createdAt);
      const { data } = await q.limit(1).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId, note: 'not in Supabase (never migrated)' }); continue; }
    matched += 1;

    if (plan.keepUuid && String(row.id).toLowerCase() !== plan.rowId) {
      idNotPreserved.push({ legacyId: plan.legacyId, supabaseId: row.id });
    }
    if (String(row.business_id).toLowerCase() !== String(businessId).toLowerCase()) {
      businessMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, expected: businessId, actual: row.business_id });
    }

    const expectProduct = plan.productCode ? (productIdByCode.get(plan.productCode) ?? null) : null;
    const actualProduct = row.product_id ? String(row.product_id).toLowerCase() : null;
    if (plan.productCode && expectProduct && actualProduct !== String(expectProduct).toLowerCase()) {
      productMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, expectedCode: plan.productCode, expected: expectProduct, actual: row.product_id });
    }

    for (const { field, set, legacy } of [
      { field: 'venue_id', set: venueIds, legacy: plan.venueLegacyId },
      { field: 'event_id', set: eventIds, legacy: plan.eventLegacyId },
    ]) {
      const expect = legacy && set.has(String(legacy).toLowerCase()) ? String(legacy).toLowerCase() : null;
      const actual = row[field] ? String(row[field]).toLowerCase() : null;
      if (actual !== expect) {
        relationshipMismatches.push({
          legacyId: plan.legacyId, supabaseId: row.id, field, expected: expect, actual: row[field],
          severity: legacy && !expect ? 'info' : 'error',
        });
      }
    }

    for (const col of CAMPAIGN_COLUMNS) {
      if (!campColEq(col, row[col], plan.row[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: plan.row[col], supabase: row[col] });
      }
    }
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at });
    }
  }

  const hard = idNotPreserved.length + businessMismatches.length + productMismatches.length
    + fieldMismatches.length + relationshipMismatches.filter((r) => r.severity === 'error').length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: {
      unmappable, missingUser, missingBusiness, missingRows, idNotPreserved,
      businessMismatches, productMismatches, relationshipMismatches, fieldMismatches, createdAtMismatches,
    },
  };
}

/**
 * @param {object} admin  service-role client
 * @param {{ products?: object[], campaigns?: object[] }} exp
 */
export async function reconcilePromotions(admin, exp = {}) {
  const [authIdIndex, venueIds, eventIds, productIdByCode] = await Promise.all([
    listAuthIdIndex(admin), loadVenueIds(admin), loadEventIds(admin), loadProductIdByCode(admin),
  ]);

  const products = await reconcileProducts(admin, exp.products);
  const campaigns = await reconcileCampaigns(admin, exp.campaigns, { authIdIndex, venueIds, eventIds, productIdByCode });

  return { pass: products.pass && campaigns.pass, products, campaigns };
}
