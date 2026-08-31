/**
 * Phase 1 Step 9 — ARTISTS reconciliation. READ-ONLY.
 *
 * Compares the Base44 export (Artist / PromoterProfile / StaffProfile /
 * EventArtist) against live Supabase and returns a structured report. Never
 * writes, never "fixes" — every unexplained mismatch is listed. Timestamps are
 * compared by absolute instant, not string.
 *
 * `skipped` rows from the migration (unresolved user / venue / event / artist,
 * or a deduped duplicate) are reported but do NOT fail reconciliation — a row
 * that WAS created must match exactly.
 */
import {
  mapArtistRow, mapPromoterRow, mapStaffRow, mapEventArtistRow, newestFirst,
  ARTIST_COLUMNS, PROMOTER_COLUMNS, STAFF_COLUMNS, EVENT_ARTIST_COLUMNS,
  loadArtistIds, loadEventIds,
} from './artists.mjs';
import { sameValue } from './profiles.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';

function instantEq(a, b) {
  const x = a == null || a === '' ? null : Date.parse(a);
  const y = b == null || b === '' ? null : Date.parse(b);
  return x === y;
}

async function loadVenueIdSet(admin) {
  const ids = new Set();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from('venues').select('id').range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) ids.add(String(r.id).toLowerCase());
    if (!data || data.length < 1000) break;
  }
  return ids;
}

/** Reconcile one profile table (artists | promoter_profiles). */
async function reconcileProfile(admin, list, mapFn, table, columns, authIdIndex) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapFn(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from(table).select('*', { count: 'exact', head: true });

  const fieldMismatches = [];
  const relationshipMismatches = [];
  const createdAtMismatches = [];
  const missingUser = [];
  const missingRows = [];
  const seenUser = new Set();
  const duplicateUsers = [];
  let matched = 0;

  for (const plan of newestFirst(plans)) {
    const userId = authIdIndex.get(String(plan.userLegacyId).toLowerCase()) ?? null;
    if (!userId) { missingUser.push({ legacyId: plan.legacyId, userLegacyId: plan.userLegacyId }); continue; }
    if (seenUser.has(userId)) { duplicateUsers.push({ legacyId: plan.legacyId, userId }); continue; }
    seenUser.add(userId);

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from(table).select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    }
    if (!row) {
      const { data } = await admin.from(table).select('*').eq('user_id', userId).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId, userId }); continue; }
    matched += 1;

    for (const col of columns) {
      if (!sameValue(row[col], plan.row[col])) {
        fieldMismatches.push({
          legacyId: plan.legacyId, supabaseId: row.id, field: col,
          base44: plan.row[col], supabase: row[col],
        });
      }
    }
    if (String(row.user_id).toLowerCase() !== userId) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, expected: userId, actual: row.user_id, severity: 'error',
      });
    }
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at,
      });
    }
  }

  const hard = missingRows.length + fieldMismatches.length + relationshipMismatches.length + createdAtMismatches.length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: { unmappable, missingUser, duplicateUsers, missingRows, fieldMismatches, relationshipMismatches, createdAtMismatches },
  };
}

async function reconcileStaff(admin, list, authIdIndex, venueIds) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapStaffRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('staff_profiles').select('*', { count: 'exact', head: true });

  const fieldMismatches = [];
  const venueMismatches = [];
  const createdAtMismatches = [];
  const missingUser = [];
  const missingRows = [];
  const seenUser = new Set();
  const duplicateUsers = [];
  let matched = 0;

  for (const plan of newestFirst(plans)) {
    const userId = authIdIndex.get(String(plan.userLegacyId).toLowerCase()) ?? null;
    if (!userId) { missingUser.push({ legacyId: plan.legacyId, userLegacyId: plan.userLegacyId }); continue; }
    if (seenUser.has(userId)) { duplicateUsers.push({ legacyId: plan.legacyId, userId }); continue; }
    seenUser.add(userId);

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from('staff_profiles').select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    }
    if (!row) {
      const { data } = await admin.from('staff_profiles').select('*').eq('user_id', userId).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId, userId }); continue; }
    matched += 1;

    // expected venue_id (resolved) + association downgrade rule
    const expectedVenue = plan.venueLegacyId && venueIds.has(String(plan.venueLegacyId).toLowerCase())
      ? String(plan.venueLegacyId).toLowerCase() : null;
    const expectedAssoc = (!expectedVenue && plan.row.association_status !== 'none')
      ? 'none' : plan.row.association_status;

    for (const col of STAFF_COLUMNS) {
      const want = col === 'association_status' ? expectedAssoc : plan.row[col];
      if (!sameValue(row[col], want)) {
        fieldMismatches.push({
          legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: want, supabase: row[col],
        });
      }
    }
    if ((row.venue_id ? String(row.venue_id).toLowerCase() : null) !== expectedVenue) {
      venueMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, expected: expectedVenue, actual: row.venue_id,
        severity: plan.venueLegacyId && !expectedVenue ? 'info' : 'error',
      });
    }
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at });
    }
  }

  const hard = missingRows.length + fieldMismatches.length + createdAtMismatches.length
    + venueMismatches.filter((m) => m.severity === 'error').length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: { unmappable, missingUser, duplicateUsers, missingRows, fieldMismatches, venueMismatches, createdAtMismatches },
  };
}

async function reconcileEventArtists(admin, list, eventIds, artistIds, authIdIndex) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapEventArtistRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('event_artists').select('*', { count: 'exact', head: true });

  const fieldMismatches = [];
  const relationshipMismatches = [];
  const missingParent = [];
  const missingRows = [];
  const seenPair = new Set();
  const duplicatePairs = [];
  let matched = 0;

  for (const plan of newestFirst(plans)) {
    const eventId = eventIds.has(String(plan.eventLegacyId).toLowerCase())
      ? String(plan.eventLegacyId).toLowerCase() : null;
    const artistId = artistIds.get(String(plan.artistLegacyId).toLowerCase()) ?? null;
    if (!eventId) { missingParent.push({ legacyId: plan.legacyId, kind: 'event', ref: plan.eventLegacyId }); continue; }
    if (!artistId) { missingParent.push({ legacyId: plan.legacyId, kind: 'artist', ref: plan.artistLegacyId }); continue; }
    const pair = `${eventId}::${artistId}`;
    if (seenPair.has(pair)) { duplicatePairs.push({ legacyId: plan.legacyId, pair }); continue; }
    seenPair.add(pair);

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from('event_artists').select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    }
    if (!row) {
      const { data } = await admin.from('event_artists').select('*')
        .eq('event_id', eventId).eq('artist_id', artistId).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId, eventId, artistId }); continue; }
    matched += 1;

    for (const col of EVENT_ARTIST_COLUMNS) {
      if (!sameValue(row[col], plan.row[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: plan.row[col], supabase: row[col] });
      }
    }
    if (String(row.event_id).toLowerCase() !== eventId || String(row.artist_id).toLowerCase() !== artistId) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id,
        expected: { eventId, artistId }, actual: { eventId: row.event_id, artistId: row.artist_id }, severity: 'error',
      });
    }
    if (plan.requestedAt && !instantEq(row.requested_at, plan.requestedAt)) {
      fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: 'requested_at', base44: plan.requestedAt, supabase: row.requested_at });
    }
    if (plan.respondedAt && !instantEq(row.responded_at, plan.respondedAt)) {
      fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: 'responded_at', base44: plan.respondedAt, supabase: row.responded_at });
    }
    void authIdIndex;
  }

  const hard = missingRows.length + fieldMismatches.length + relationshipMismatches.length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: { unmappable, missingParent, duplicatePairs, missingRows, fieldMismatches, relationshipMismatches },
  };
}

/**
 * @param {object} admin  service-role client
 * @param {{ artists?: object[], promoters?: object[], staff?: object[], eventArtists?: object[] }} exp
 */
export async function reconcileArtists(admin, exp = {}) {
  const authIdIndex = await listAuthIdIndex(admin);
  const venueIds = await loadVenueIdSet(admin);
  const eventIds = await loadEventIds(admin);
  const artistIds = await loadArtistIds(admin);

  const artists = await reconcileProfile(admin, exp.artists, mapArtistRow, 'artists', ARTIST_COLUMNS, authIdIndex);
  const promoters = await reconcileProfile(admin, exp.promoters, mapPromoterRow, 'promoter_profiles', PROMOTER_COLUMNS, authIdIndex);
  const staff = await reconcileStaff(admin, exp.staff, authIdIndex, venueIds);
  const eventArtists = await reconcileEventArtists(admin, exp.eventArtists, eventIds, artistIds, authIdIndex);

  return {
    pass: artists.pass && promoters.pass && staff.pass && eventArtists.pass,
    artists, promoters, staff, eventArtists,
  };
}
