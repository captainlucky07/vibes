/**
 * Phase 1 Step 16 — BOOKINGS reconciliation. READ-ONLY.
 *
 * Compares the Base44 `Booking` export against live Supabase staging
 * (`public.bookings` + the migrated venue / event / staff id sets). Never writes,
 * never "fixes".
 *
 * `pass = hard === 0`. Skipped / unmappable / unresolved rows are reported but do
 * NOT fail reconciliation; a booking that WAS created must match.
 */
import { mapBookingRow, BOOKING_COLUMNS, instantEq } from './bookings.mjs';
import { sameValue } from './profiles.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';
import { loadVenueIds } from './events.mjs';
import { loadEventIds, loadStaffProfileIds } from './artists.mjs';

export async function reconcileBookings(admin, exportList) {
  const list = Array.isArray(exportList) ? exportList : [];
  const [authIdIndex, venueIds, eventIds, staffIds] = await Promise.all([
    listAuthIdIndex(admin), loadVenueIds(admin), loadEventIds(admin), loadStaffProfileIds(admin),
  ]);

  const plans = [];
  const unmappable = [];
  for (const src of list) {
    const m = mapBookingRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }

  const { count: totalBookings } = await admin
    .from('bookings').select('*', { count: 'exact', head: true });

  const missingRows = [];        // info (may be a skipped venue-unresolved row)
  const idNotPreserved = [];     // hard
  const venueMismatches = [];    // hard
  const relationshipMismatches = []; // info (unmigrated FK) / hard (wrong)
  const fieldMismatches = [];    // hard
  const createdAtMismatches = []; // info
  let matched = 0;

  for (const plan of plans) {
    const venueId = venueIds.has(String(plan.venueLegacyId).toLowerCase())
      ? String(plan.venueLegacyId).toLowerCase() : null;
    if (!venueId) { missingRows.push({ legacyId: plan.legacyId, note: 'venue not migrated — booking skipped' }); continue; }

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from('bookings').select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    }
    if (!row && plan.row.reference) {
      const { data } = await admin.from('bookings').select('*')
        .eq('venue_id', venueId).eq('reference', plan.row.reference).limit(1).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId, note: 'not in Supabase (never migrated or generated reference)' }); continue; }
    matched += 1;

    if (plan.keepUuid && String(row.id).toLowerCase() !== plan.rowId) {
      idNotPreserved.push({ legacyId: plan.legacyId, supabaseId: row.id });
    }
    if (String(row.venue_id).toLowerCase() !== venueId) {
      venueMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, expected: venueId, actual: row.venue_id });
    }

    const expectEvent = plan.eventLegacyId && eventIds.has(String(plan.eventLegacyId).toLowerCase())
      ? String(plan.eventLegacyId).toLowerCase() : null;
    const actualEvent = row.event_id ? String(row.event_id).toLowerCase() : null;
    if (actualEvent !== expectEvent) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, field: 'event_id',
        expected: expectEvent, actual: row.event_id,
        severity: plan.eventLegacyId && !expectEvent ? 'info' : 'error',
      });
    }
    const expectStaff = plan.staffLegacyId && staffIds.has(String(plan.staffLegacyId).toLowerCase())
      ? String(plan.staffLegacyId).toLowerCase() : null;
    const actualStaff = row.preferred_staff_id ? String(row.preferred_staff_id).toLowerCase() : null;
    if (actualStaff !== expectStaff) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, field: 'preferred_staff_id',
        expected: expectStaff, actual: row.preferred_staff_id,
        severity: plan.staffLegacyId && !expectStaff ? 'info' : 'error',
      });
    }

    // field-level — `reference` is only compared when Base44 carried one (a
    // generated reference legitimately differs from the export).
    for (const col of BOOKING_COLUMNS) {
      if (col === 'reference' && !plan.row.reference) continue;
      if (!sameValue(row[col], plan.row[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: plan.row[col], supabase: row[col] });
      }
    }

    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at });
    }
  }

  // global: `reference` is UNIQUE — a duplicate anywhere is a hard integrity failure
  const duplicateReferences = [];
  const byRef = new Map();
  for (let from = 0; ; from += 1000) {
    const { data } = await admin.from('bookings').select('id, reference').range(from, from + 999);
    for (const r of data ?? []) {
      const arr = byRef.get(r.reference) ?? [];
      arr.push(r.id);
      byRef.set(r.reference, arr);
    }
    if (!data || data.length < 1000) break;
  }
  for (const [reference, ids] of byRef) {
    if (ids.length > 1) duplicateReferences.push({ reference, bookingIds: ids });
  }

  const hard = idNotPreserved.length + venueMismatches.length + fieldMismatches.length
    + duplicateReferences.length
    + relationshipMismatches.filter((r) => r.severity === 'error').length;

  return {
    pass: hard === 0,
    totals: {
      inExport: list.length,
      mappable: plans.length,
      unmappable: unmappable.length,
      matched,
      totalInSupabase: totalBookings ?? 0,
    },
    discrepancies: {
      unmappable, missingRows, idNotPreserved, venueMismatches, relationshipMismatches,
      fieldMismatches, createdAtMismatches, duplicateReferences,
    },
  };
}
