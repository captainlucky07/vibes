/**
 * Phase 1 Step 8 — EVENTS reconciliation. READ-ONLY.
 *
 * Compares the Base44 event export against live Supabase staging (`public.events`
 * + the venue relationship) and returns a structured report. Never writes, never
 * "fixes" — every unexplained mismatch is listed. Timestamps are compared by
 * absolute instant (`Date.parse` ms), not string, so an equivalent ISO
 * representation is not a false positive but a real time shift is caught.
 */
import { mapEventRow, resolveVenue, eventFieldEq, EVENT_COLUMNS, loadVenueIds } from './events.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';
import { mediaMovedToStorage, mediaArrayMovedToStorage } from './storage.mjs';

const FIELD_GROUPS = {
  title: ['title'],
  time: ['start_at', 'end_at'],
  publication_status: ['publication_status'],
  featured: ['featured'],
  media: ['flyer_path', 'photos'],
  ticketing: ['has_tickets', 'has_tables', 'ticket_info', 'table_info', 'price_from'],
  counters: ['views', 'saves', 'shares'],
  other: EVENT_COLUMNS.filter((c) => ![
    'title', 'start_at', 'end_at', 'publication_status', 'featured',
    'flyer_path', 'photos', 'has_tickets', 'has_tables', 'ticket_info',
    'table_info', 'price_from', 'views', 'saves', 'shares',
    'venue_id', 'promoter_id', 'host_user_id', 'kind',
  ].includes(c)),
};

export async function reconcileEvents(admin, eventsExport) {
  const list = Array.isArray(eventsExport) ? eventsExport : [];
  const venueIds = await loadVenueIds(admin);
  const authIdIndex = await listAuthIdIndex(admin);

  const plans = [];
  const unmappable = [];
  for (const src of list) {
    const m = mapEventRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }

  const { count: totalEvents } = await admin.from('events').select('*', { count: 'exact', head: true });

  const mismatches = { title: [], time: [], publication_status: [], featured: [], media: [], ticketing: [], counters: [], other: [], venue: [], promoter: [], created_at: [] };
  const mediaMigrated = []; // media that Step 13 moved to Storage — reconcile-storage.mjs owns it
  const missingVenue = [];
  const missingEventIds = [];
  const remappedIds = [];
  let matched = 0;

  for (const plan of plans) {
    const venueId = resolveVenue(plan.venueLegacyId, venueIds);
    if (!venueId) { missingVenue.push({ legacyId: plan.legacyId, venueLegacyId: plan.venueLegacyId }); continue; }

    let row = null;
    if (plan.eventId) {
      const { data } = await admin.from('events').select('*').eq('id', plan.eventId).maybeSingle();
      row = data;
    }
    if (!row) {
      const { data } = await admin.from('events').select('*')
        .eq('venue_id', venueId).eq('title', plan.event.title).eq('start_at', plan.event.start_at)
        .limit(1).maybeSingle();
      row = data;
      if (row && !plan.eventId) remappedIds.push({ legacyId: plan.legacyId, supabaseId: row.id });
    }
    if (!row) { missingEventIds.push({ legacyId: plan.legacyId, title: plan.event.title }); continue; }
    matched += 1;

    for (const [group, cols] of Object.entries(FIELD_GROUPS)) {
      for (const col of cols) {
        if (group === 'media') {
          const moved = col === 'photos'
            ? mediaArrayMovedToStorage(plan.event[col], row[col])
            : mediaMovedToStorage(plan.event[col], row[col]);
          if (moved) {
            mediaMigrated.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col });
            continue;
          }
        }
        if (!eventFieldEq(col, row[col], plan.event[col])) {
          mismatches[group].push({
            legacyId: plan.legacyId, supabaseId: row.id, field: col,
            base44: plan.event[col], supabase: row[col],
          });
        }
      }
    }

    // created_at: preserved from the export (tonight.js freshnessBoost reads it).
    if (plan.createdAt && !eventFieldEq('start_at', row.created_at, plan.createdAt)) {
      mismatches.created_at.push({
        legacyId: plan.legacyId, supabaseId: row.id, field: 'created_at',
        base44: plan.createdAt, supabase: row.created_at,
      });
    }

    // relationship: the row must point at the resolved venue
    if (String(row.venue_id).toLowerCase() !== venueId) {
      mismatches.venue.push({ legacyId: plan.legacyId, supabaseId: row.id, expected: venueId, actual: row.venue_id, severity: 'error' });
    }
    // promoter: if the Base44 promoter migrated, the row should carry that id;
    // an unresolved promoter → null is expected (informational).
    const expectPromoter = plan.promoterLegacyId
      ? (authIdIndex.get(String(plan.promoterLegacyId).toLowerCase()) ?? null)
      : null;
    if (expectPromoter && String(row.promoter_id ?? '').toLowerCase() !== expectPromoter) {
      mismatches.promoter.push({ legacyId: plan.legacyId, supabaseId: row.id, expected: expectPromoter, actual: row.promoter_id, severity: 'error' });
    }
    if (!expectPromoter && plan.promoterLegacyId && row.promoter_id == null) {
      mismatches.promoter.push({ legacyId: plan.legacyId, supabaseId: row.id, note: `Base44 promoter ${plan.promoterLegacyId} not migrated — promoter_id null`, severity: 'info' });
    }
  }

  // `unmappable` (bad export data) and `missingVenue` (the event's venue was not
  // migrated — a known cross-domain gap, event deliberately NOT created) are
  // reported but do NOT fail reconciliation; an event that WAS created must
  // match exactly.
  const hard =
    missingEventIds.length +
    mismatches.title.length + mismatches.time.length + mismatches.publication_status.length +
    mismatches.featured.length + mismatches.media.length + mismatches.ticketing.length +
    mismatches.counters.length + mismatches.other.length + mismatches.venue.length +
    mismatches.created_at.length +
    mismatches.promoter.filter((m) => m.severity === 'error').length;

  return {
    pass: hard === 0,
    totals: {
      base44EventsInExport: list.length,
      mappableEvents: plans.length,
      unmappable: unmappable.length,
      matchedInSupabase: matched,
      totalSupabaseEvents: totalEvents ?? 0,
      remappedIds: remappedIds.length,
    },
    discrepancies: {
      unmappable,
      missingVenue,
      missingEventIds,
      remappedIds,
      mismatchedTitles: mismatches.title,
      timeMismatches: mismatches.time,
      publicationStatusMismatches: mismatches.publication_status,
      featuredMismatches: mismatches.featured,
      mediaMismatches: mismatches.media,
      mediaMigratedToStorage: mediaMigrated,
      ticketingMismatches: mismatches.ticketing,
      counterMismatches: mismatches.counters,
      otherFieldMismatches: mismatches.other,
      createdAtMismatches: mismatches.created_at,
      venueRelationshipMismatches: mismatches.venue,
      promoterMismatches: mismatches.promoter,
    },
  };
}
