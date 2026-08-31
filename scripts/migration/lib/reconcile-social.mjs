/**
 * Phase 1 Step 10 — FOLLOWS + REVIEWS reconciliation. READ-ONLY.
 *
 * Compares the Base44 export against live Supabase and returns a structured
 * report. Never writes, never "fixes". Timestamps compared by instant.
 * `skipped` rows (unresolved FK / dedup) are reported but do NOT fail
 * reconciliation — a row that WAS created must match exactly.
 */
import { mapFollowRow, newestFirst as followsNewestFirst, resolveTarget } from './follows.mjs';
import { mapReviewRow, newestFirst as reviewsNewestFirst, REVIEW_COLUMNS } from './reviews.mjs';
import { sameValue } from './profiles.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';
import { loadVenueIds } from './events.mjs';
import { loadEventIds, loadArtistIds } from './artists.mjs';

function instantEq(a, b) {
  const x = a == null || a === '' ? null : Date.parse(a);
  const y = b == null || b === '' ? null : Date.parse(b);
  return x === y;
}

async function reconcileFollows(admin, list, ctx) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapFollowRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('follows').select('*', { count: 'exact', head: true });

  const relationshipMismatches = [];
  const createdAtMismatches = [];
  const missingParent = [];
  const missingRows = [];
  const seen = new Set();
  const duplicates = [];
  let matched = 0;

  for (const plan of followsNewestFirst(plans)) {
    const followerId = ctx.authIdIndex.get(String(plan.followerLegacyId).toLowerCase()) ?? null;
    if (!followerId) { missingParent.push({ legacyId: plan.legacyId, kind: 'follower', ref: plan.followerLegacyId }); continue; }
    const targetId = resolveTarget(plan, ctx);
    if (!targetId) { missingParent.push({ legacyId: plan.legacyId, kind: plan.targetType, ref: plan.targetLegacyId }); continue; }

    const key = `${followerId}::${plan.targetType}::${targetId}`;
    if (seen.has(key)) { duplicates.push({ legacyId: plan.legacyId, key }); continue; }
    seen.add(key);

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from('follows').select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    }
    if (!row) {
      const { data } = await admin.from('follows').select('*')
        .eq('follower_id', followerId).eq('target_type', plan.targetType).eq('target_id', targetId)
        .maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId, key }); continue; }
    matched += 1;

    // the correct typed column must be set, the others null, target_type must match
    const okShape = row.target_type === plan.targetType
      && String(row[plan.targetColumn] ?? '').toLowerCase() === targetId
      && String(row.target_id ?? '').toLowerCase() === targetId
      && ['venue_id', 'artist_id', 'event_id', 'target_user_id']
        .filter((c) => c !== plan.targetColumn).every((c) => row[c] == null);
    if (!okShape) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, expected: { targetType: plan.targetType, targetId },
        actual: { target_type: row.target_type, target_id: row.target_id }, severity: 'error',
      });
    }
    if (String(row.follower_id).toLowerCase() !== followerId) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, expected: { followerId }, actual: { follower_id: row.follower_id }, severity: 'error',
      });
    }
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at });
    }
  }

  const hard = missingRows.length + relationshipMismatches.length + createdAtMismatches.length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: { unmappable, missingParent, duplicates, missingRows, relationshipMismatches, createdAtMismatches },
  };
}

async function reconcileReviews(admin, list, authIdIndex, venueIds) {
  const plans = [];
  const unmappable = [];
  for (const src of Array.isArray(list) ? list : []) {
    const m = mapReviewRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }
  const { count: total } = await admin.from('reviews').select('*', { count: 'exact', head: true });

  const fieldMismatches = [];
  const relationshipMismatches = [];
  const createdAtMismatches = [];
  const missingParent = [];
  const missingRows = [];
  const seen = new Set();
  const duplicates = [];
  let matched = 0;

  for (const plan of reviewsNewestFirst(plans)) {
    const authorId = authIdIndex.get(String(plan.authorLegacyId).toLowerCase()) ?? null;
    if (!authorId) { missingParent.push({ legacyId: plan.legacyId, kind: 'author', ref: plan.authorLegacyId }); continue; }
    const venueId = venueIds.has(String(plan.venueLegacyId).toLowerCase())
      ? String(plan.venueLegacyId).toLowerCase() : null;
    if (!venueId) { missingParent.push({ legacyId: plan.legacyId, kind: 'venue', ref: plan.venueLegacyId }); continue; }

    const key = `${venueId}::${authorId}`;
    if (seen.has(key)) { duplicates.push({ legacyId: plan.legacyId, key }); continue; }
    seen.add(key);

    let row = null;
    if (plan.rowId) {
      const { data } = await admin.from('reviews').select('*').eq('id', plan.rowId).maybeSingle();
      row = data;
    }
    if (!row) {
      const { data } = await admin.from('reviews').select('*')
        .eq('venue_id', venueId).eq('author_id', authorId).is('deleted_at', null).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId, key }); continue; }
    matched += 1;

    for (const col of REVIEW_COLUMNS) {
      if (!sameValue(row[col], plan.row[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: plan.row[col], supabase: row[col] });
      }
    }
    if (String(row.venue_id).toLowerCase() !== venueId || String(row.author_id).toLowerCase() !== authorId) {
      relationshipMismatches.push({
        legacyId: plan.legacyId, supabaseId: row.id, expected: { venueId, authorId },
        actual: { venue_id: row.venue_id, author_id: row.author_id }, severity: 'error',
      });
    }
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      createdAtMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, base44: plan.createdAt, supabase: row.created_at });
    }
  }

  const hard = missingRows.length + fieldMismatches.length + relationshipMismatches.length + createdAtMismatches.length;
  return {
    pass: hard === 0,
    totals: { inExport: (list ?? []).length, mappable: plans.length, unmappable: unmappable.length, matched, totalInSupabase: total ?? 0 },
    discrepancies: { unmappable, missingParent, duplicates, missingRows, fieldMismatches, relationshipMismatches, createdAtMismatches },
  };
}

/**
 * @param {object} admin  service-role client
 * @param {{ follows?: object[], reviews?: object[] }} exp
 */
export async function reconcileSocial(admin, exp = {}) {
  const authIdIndex = await listAuthIdIndex(admin);
  const venueIds = await loadVenueIds(admin);
  const eventIds = await loadEventIds(admin);
  const artistIds = await loadArtistIds(admin);

  const follows = await reconcileFollows(admin, exp.follows, { authIdIndex, venueIds, eventIds, artistIds });
  const reviews = await reconcileReviews(admin, exp.reviews, authIdIndex, venueIds);

  return { pass: follows.pass && reviews.pass, follows, reviews };
}
