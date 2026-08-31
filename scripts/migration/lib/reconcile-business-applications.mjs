/**
 * Phase 1 Step 14B — BUSINESS-APPLICATIONS reconciliation. READ-ONLY.
 *
 * Compares the Base44 `BusinessApplication` export against live Supabase staging
 * (`business_applications` + `businesses` + `business_members`). Never writes,
 * never "fixes" — every unexplained mismatch is listed.
 *
 * `pass = hard === 0`. Skipped / unmappable / unresolved rows are reported but
 * do NOT fail reconciliation; an application that WAS created must match.
 */
import { mapBusinessApplicationRow, BIZAPP_COLUMNS, instantEq } from './business-applications.mjs';
import { sameValue } from './profiles.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';
import { loadVenueIds } from './events.mjs';

export async function reconcileBusinessApplications(admin, exportList) {
  const list = Array.isArray(exportList) ? exportList : [];
  const authIdIndex = await listAuthIdIndex(admin);
  const venueIds = await loadVenueIds(admin);

  const plans = [];
  const unmappable = [];
  for (const src of list) {
    const m = mapBusinessApplicationRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }

  const { count: totalApps } = await admin.from('business_applications').select('*', { count: 'exact', head: true });

  const fieldMismatches = [];
  const relationshipMismatches = [];
  const ownershipMismatches = [];
  const createdAtMismatches = [];
  const missingOwner = [];
  const missingRows = [];
  const idNotPreserved = [];
  const duplicateOpen = [];
  const deduplicatedOpen = []; // export rows dropped by the one-open-per-business rule (info)
  const seenOpenBiz = new Set(); // distinct open Supabase app ids
  let matched = 0;

  for (const plan of plans) {
    const ownerId = authIdIndex.get(String(plan.ownerLegacyId).toLowerCase()) ?? null;
    if (!ownerId) { missingOwner.push({ legacyId: plan.legacyId, ref: plan.ownerLegacyId }); continue; }

    // the owner's business
    const { data: m } = await admin.from('business_members').select('business_id')
      .eq('user_id', ownerId).eq('role', 'business_owner').limit(1).maybeSingle();
    const businessId = m?.business_id ?? null;

    let row = null;
    if (plan.appId) {
      const { data } = await admin.from('business_applications').select('*').eq('id', plan.appId).maybeSingle();
      row = data;
      if (!row && plan.isOpen && businessId) {
        // a preserved-UUID row that is NOT in the DB, while the business already
        // has an open application → this export row was deduplicated at migrate
        // time (business_applications_open_uniq). Not a mismatch.
        const { data: openRow } = await admin.from('business_applications').select('id')
          .eq('business_id', businessId).not('status', 'in', '(approved,rejected)').limit(1).maybeSingle();
        if (openRow) {
          deduplicatedOpen.push({ legacyId: plan.legacyId, keptAppId: openRow.id });
          continue;
        }
      }
    } else if (businessId) {
      const { data } = await admin.from('business_applications').select('*')
        .eq('business_id', businessId).not('status', 'in', '(approved,rejected)')
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId }); continue; }
    matched += 1;

    if (plan.keepUuid && String(row.id).toLowerCase() !== plan.appId) {
      idNotPreserved.push({ legacyId: plan.legacyId, supabaseId: row.id });
    }

    for (const col of BIZAPP_COLUMNS) {
      if (!sameValue(row[col], plan.app[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: plan.app[col], supabase: row[col] });
      }
    }

    const expectVenue = plan.venueLegacyId && venueIds.has(String(plan.venueLegacyId).toLowerCase())
      ? String(plan.venueLegacyId).toLowerCase() : null;
    const actualVenue = row.venue_id ? String(row.venue_id).toLowerCase() : null;
    if (actualVenue !== expectVenue) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, field: 'venue_id',
        expected: expectVenue, actual: row.venue_id,
        severity: plan.venueLegacyId && !expectVenue ? 'info' : 'error',
      });
    }

    // ownership: the row's business must be owned by the migrated owner
    if (businessId && String(row.business_id).toLowerCase() !== String(businessId).toLowerCase()) {
      ownershipMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, expected: businessId, actual: row.business_id, severity: 'error' });
    } else if (businessId) {
      const { data: owns } = await admin.from('business_members').select('user_id')
        .eq('business_id', row.business_id).eq('user_id', ownerId).eq('role', 'business_owner').maybeSingle();
      if (!owns) {
        ownershipMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, note: 'owner is not a business_owner member of the row\'s business', severity: 'error' });
      }
    }

    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at });
    }

    if (!['approved', 'rejected'].includes(row.status)) seenOpenBiz.add(String(row.id));
  }

  // an actual duplicate: more than one OPEN application for the same business
  const { data: allOpen } = await admin.from('business_applications')
    .select('id, business_id').not('status', 'in', '(approved,rejected)');
  const openByBiz = new Map();
  for (const r of allOpen ?? []) {
    const arr = openByBiz.get(r.business_id) ?? [];
    arr.push(r.id);
    openByBiz.set(r.business_id, arr);
  }
  for (const [businessId, ids] of openByBiz) {
    if (ids.length > 1) duplicateOpen.push({ businessId, appIds: ids, severity: 'error' });
  }

  const hard = missingRows.length + fieldMismatches.length + createdAtMismatches.length
    + idNotPreserved.length + duplicateOpen.length
    + relationshipMismatches.filter((r) => r.severity === 'error').length
    + ownershipMismatches.filter((r) => r.severity === 'error').length;

  return {
    pass: hard === 0,
    totals: {
      inExport: list.length,
      mappable: plans.length,
      unmappable: unmappable.length,
      matched,
      totalInSupabase: totalApps ?? 0,
    },
    discrepancies: {
      unmappable, missingOwner, missingRows, idNotPreserved, deduplicatedOpen,
      fieldMismatches, relationshipMismatches, ownershipMismatches,
      createdAtMismatches, duplicateOpen,
    },
  };
}
