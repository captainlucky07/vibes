import { describe, it, expect } from 'vitest';
import {
  mapEventRow, analyzeEvents, resolveVenue, EVENT_COLUMNS, EVENT_MIGRATION_VERSION,
} from '../lib/events.mjs';

const EU = 'eeeeeeee-1111-4111-8111-111111111111'; // event uuid
const VU = 'cccccccc-1111-4111-8111-111111111111'; // venue uuid
const PU = '11111111-1111-4111-8111-111111111111'; // promoter uuid
const START = '2026-09-01T20:00:00.000Z';
const END = '2026-09-02T02:30:00.000Z';

describe('mapEventRow', () => {
  const src = {
    id: EU, title: '  Friday Amapiano  ', venue_id: VU, promoter_id: PU,
    start_time: START, end_time: END, description: 'big one', music_genre: 'Amapiano',
    category: 'Club night', age_restriction: '18+', capacity: 400, hosts: 'DJ X',
    contact_info: 'wa 011', flyer_url: 'https://cdn/f.png', photos: ['a', 1, 'b'],
    has_tickets: true, has_tables: true, ticket_info: 'tiers', table_info: 'packages',
    price_from: 150, views: 40, saves: 12, shares: 3, featured: true,
    publication_status: 'published', status: 'scheduled',
  };
  const m = mapEventRow(src);

  it('maps + trims + preserves the uuid and the exact instant', () => {
    expect(m.ok).toBe(true);
    expect(m.keepUuid).toBe(true);
    expect(m.eventId).toBe(EU.toLowerCase());
    expect(m.event.title).toBe('Friday Amapiano');
    expect(m.event.start_at).toBe(START);
    expect(m.event.end_at).toBe(END);
    expect(Date.parse(m.event.start_at)).toBe(Date.parse(START)); // same real-world moment
    expect(m.startMs).toBe(Date.parse(START));
  });

  it('aliases flyer, coerces arrays / numbers, carries server-controlled featured', () => {
    expect(m.event.flyer_path).toBe('https://cdn/f.png');
    expect(m.event.photos).toEqual(['a', 'b']);
    expect(m.event.capacity).toBe(400);
    expect(m.event.price_from).toBe(150);
    expect(m.event.views).toBe(40);
    expect(m.event.featured).toBe(true);
    expect(m.event.kind).toBe('venue');
    expect(m.venueLegacyId).toBe(VU);
    expect(m.promoterLegacyId).toBe(PU);
  });

  it('emits only EVENT_COLUMNS, no id / timestamps / venue_id / promoter_id', () => {
    expect(Object.keys(m.event).sort()).toEqual(
      EVENT_COLUMNS.filter((c) => !['venue_id', 'promoter_id'].includes(c)).sort(),
    );
    expect(m.event).not.toHaveProperty('id');
    expect(m.event).not.toHaveProperty('created_at');
    expect(m.event).not.toHaveProperty('status');
  });

  it('captures the original created_date as an insert-only createdAt instant', () => {
    const withCreated = mapEventRow({ id: EU, title: 'X', venue_id: VU, start_time: START, created_date: '2026-05-01T09:30:00.000Z' });
    expect(withCreated.createdAt).toBe('2026-05-01T09:30:00.000Z');
    expect(withCreated.event).not.toHaveProperty('created_at'); // not a diffable column
    // absent / invalid → null (Postgres default now() is used on insert)
    expect(mapEventRow({ id: EU, title: 'X', venue_id: VU, start_time: START }).createdAt).toBe(null);
    expect(mapEventRow({ id: EU, title: 'X', venue_id: VU, start_time: START, created_date: 'nope' }).createdAt).toBe(null);
  });

  it('preserves a legacy status:cancelled into publication_status', () => {
    const c = mapEventRow({ id: EU, title: 'X', venue_id: VU, start_time: START, status: 'cancelled', publication_status: 'published' });
    expect(c.event.publication_status).toBe('cancelled');
  });

  it('missing publication_status → published (Base44 default)', () => {
    expect(mapEventRow({ id: EU, title: 'X', venue_id: VU, start_time: START }).event.publication_status).toBe('published');
  });

  it('unknown publication_status → published', () => {
    expect(mapEventRow({ id: EU, title: 'X', venue_id: VU, start_time: START, publication_status: 'weird' }).event.publication_status).toBe('published');
  });

  it('rejects missing title / venue / start, and end <= start', () => {
    expect(mapEventRow({ id: EU, venue_id: VU, start_time: START }).reason).toBe('missing-title');
    expect(mapEventRow({ id: EU, title: 'X', start_time: START }).reason).toBe('missing-venue');
    expect(mapEventRow({ id: EU, title: 'X', venue_id: VU }).reason).toBe('missing-or-invalid-start');
    expect(mapEventRow({ id: EU, title: 'X', venue_id: VU, start_time: 'not-a-date' }).reason).toBe('missing-or-invalid-start');
    expect(mapEventRow({ id: EU, title: 'X', venue_id: VU, start_time: START, end_time: START }).reason).toBe('end-before-start');
  });

  it('an event crossing midnight keeps both instants', () => {
    const x = mapEventRow({ id: EU, title: 'Late', venue_id: VU, start_time: '2026-09-01T23:30:00Z', end_time: '2026-09-02T04:00:00Z' });
    expect(x.ok).toBe(true);
    expect(Date.parse(x.event.end_at) - Date.parse(x.event.start_at)).toBe(4.5 * 3600 * 1000);
  });

  it('a non-uuid legacy id → eventId null (generated at load)', () => {
    const r = mapEventRow({ id: 'evt-legacy-9', title: 'X', venue_id: VU, start_time: START });
    expect(r.keepUuid).toBe(false);
    expect(r.eventId).toBe(null);
  });
});

describe('resolveVenue', () => {
  const ids = new Set([VU.toLowerCase()]);
  it('resolves a migrated venue id (case-insensitive), else null', () => {
    expect(resolveVenue(VU, ids)).toBe(VU.toLowerCase());
    expect(resolveVenue(VU.toUpperCase(), ids)).toBe(VU.toLowerCase());
    expect(resolveVenue('cccccccc-9999-4999-8999-999999999999', ids)).toBe(null);
    expect(resolveVenue(null, ids)).toBe(null);
  });
});

describe('analyzeEvents', () => {
  const venueIds = new Set([VU.toLowerCase()]);
  const list = [
    { id: EU, title: 'A', venue_id: VU, start_time: START },
    { id: 'eeeeeeee-2222-4222-8222-222222222222', title: 'B', venue_id: 'cccccccc-0000-0000-0000-000000000999', start_time: START },
    { id: 'not-uuid', title: 'C', venue_id: VU, start_time: START },
    { id: EU, title: 'dup', venue_id: VU, start_time: START },
    { id: 'x', title: '', venue_id: VU, start_time: START },
  ];
  const a = analyzeEvents(list, { venueIds });

  it('reports the counts the runbook needs', () => {
    expect(a.base44EventCount).toBe(5);
    expect(a.mappableEventCount).toBe(4);
    expect(a.unmappable).toHaveLength(1);
    expect(a.missingVenue.map((m) => m.venueLegacyId)).toEqual(['cccccccc-0000-0000-0000-000000000999']);
    expect(a.remapped.map((r) => r.legacyId)).toEqual(['not-uuid']);
    expect(a.duplicateIds).toEqual([{ id: EU, count: 2 }]);
    expect(a.version).toBe(EVENT_MIGRATION_VERSION);
  });
});
