/**
 * Phase 1 Step 7 — VENUES reconciliation. READ-ONLY.
 *
 * Compares the Base44 venue export against live Supabase staging
 * (venues + businesses + business_members) and returns a structured report.
 * Never writes, never "fixes" — every unexplained mismatch is listed.
 */
import { mapVenueRow, resolveOwner, VENUE_COLUMNS } from './venues.mjs';
import { sameValue } from './profiles.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';
import { mediaMovedToStorage, mediaArrayMovedToStorage } from './storage.mjs';

const FIELD_GROUPS = {
  name: ['name'],
  type: ['type'],
  location: ['city', 'address', 'lat', 'lng', 'timezone'],
  media: ['logo_path', 'cover_path', 'photos'],
  status: ['verified', 'verification_type', 'featured', 'subscription_tier'],
  counters: ['vibe_score', 'follower_count'],
  other: VENUE_COLUMNS.filter((c) => ![
    'name', 'type', 'city', 'address', 'lat', 'lng', 'timezone',
    'logo_path', 'cover_path', 'photos',
    'verified', 'verification_type', 'featured', 'subscription_tier',
    'vibe_score', 'follower_count',
  ].includes(c)),
};

export async function reconcileVenues(admin, venuesExport) {
  const list = Array.isArray(venuesExport) ? venuesExport : [];
  const authIdIndex = await listAuthIdIndex(admin);

  const plans = [];
  const unmappable = [];
  for (const src of list) {
    const m = mapVenueRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }

  // totals
  const { count: totalVenues } = await admin.from('venues').select('*', { count: 'exact', head: true });
  const { count: totalBusinesses } = await admin.from('businesses').select('*', { count: 'exact', head: true });
  const { count: totalMembers } = await admin.from('business_members').select('*', { count: 'exact', head: true });

  const mismatches = { name: [], type: [], location: [], media: [], status: [], counters: [], other: [], ownership: [] };
  const mediaMigrated = []; // media that Step 13 moved to Storage — reconcile-storage.mjs owns it
  const missingOwner = [];
  const missingVenueIds = [];
  const remappedIds = [];
  let matched = 0;

  for (const plan of plans) {
    const ownerAuthId = resolveOwner(plan.ownerLegacyId, authIdIndex);
    if (!ownerAuthId) { missingOwner.push({ legacyId: plan.legacyId, ownerLegacyId: plan.ownerLegacyId }); continue; }

    // find the venue
    let row = null;
    if (plan.venueId) {
      const { data } = await admin.from('venues').select('*').eq('id', plan.venueId).maybeSingle();
      row = data;
    }
    if (!row) {
      // fall back to (owner's business, name)
      const { data: memberships } = await admin
        .from('business_members').select('business_id').eq('user_id', ownerAuthId).eq('role', 'business_owner');
      const bizIds = (memberships ?? []).map((m) => m.business_id);
      if (bizIds.length) {
        const { data } = await admin
          .from('venues').select('*').in('business_id', bizIds).eq('name', plan.venue.name).limit(1).maybeSingle();
        row = data;
        if (row && !plan.venueId) remappedIds.push({ legacyId: plan.legacyId, supabaseId: row.id });
      }
    }
    if (!row) { missingVenueIds.push({ legacyId: plan.legacyId, name: plan.venue.name }); continue; }
    matched += 1;

    // field comparison
    for (const [group, cols] of Object.entries(FIELD_GROUPS)) {
      for (const col of cols) {
        if (group === 'media') {
          const moved = col === 'photos'
            ? mediaArrayMovedToStorage(plan.venue[col], row[col])
            : mediaMovedToStorage(plan.venue[col], row[col]);
          if (moved) {
            mediaMigrated.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col });
            continue;
          }
        }
        if (!sameValue(row[col], plan.venue[col])) {
          mismatches[group].push({
            legacyId: plan.legacyId, supabaseId: row.id, field: col,
            base44: plan.venue[col], supabase: row[col],
          });
        }
      }
    }

    // business relationship: the venue's business must have `ownerAuthId` as a
    // business_owner member.
    const { data: ownerMembers } = await admin
      .from('business_members').select('user_id')
      .eq('business_id', row.business_id).eq('role', 'business_owner');
    const owners = new Set((ownerMembers ?? []).map((m) => m.user_id));
    if (!owners.has(ownerAuthId)) {
      mismatches.ownership.push({
        legacyId: plan.legacyId, supabaseId: row.id, businessId: row.business_id,
        note: 'venue.business_id is not owned by the migrated owner', severity: 'error',
      });
    }
  }

  const hardCount =
    unmappable.length + missingOwner.length + missingVenueIds.length +
    mismatches.name.length + mismatches.type.length + mismatches.location.length +
    mismatches.media.length + mismatches.status.length + mismatches.counters.length +
    mismatches.other.length + mismatches.ownership.length;

  return {
    pass: hardCount === 0,
    totals: {
      base44VenuesInExport: list.length,
      mappableVenues: plans.length,
      unmappable: unmappable.length,
      matchedInSupabase: matched,
      totalSupabaseVenues: totalVenues ?? 0,
      totalSupabaseBusinesses: totalBusinesses ?? 0,
      totalSupabaseBusinessMembers: totalMembers ?? 0,
      remappedIds: remappedIds.length,
    },
    discrepancies: {
      unmappable,
      missingOwner,
      missingVenueIds,
      remappedIds,
      mismatchedNames: mismatches.name,
      mismatchedTypes: mismatches.type,
      locationMismatches: mismatches.location,
      mediaMismatches: mismatches.media,
      mediaMigratedToStorage: mediaMigrated,
      statusMismatches: mismatches.status,
      counterMismatches: mismatches.counters,
      otherFieldMismatches: mismatches.other,
      ownershipMismatches: mismatches.ownership,
    },
  };
}
