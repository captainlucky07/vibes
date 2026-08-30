import { describe, it, expect } from 'vitest';
import {
  mapVenueRow, analyzeVenues, resolveOwner, VENUE_COLUMNS, VENUE_MIGRATION_VERSION,
} from '../lib/venues.mjs';

const VU = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';   // venue uuid
const OU = '11111111-1111-4111-8111-111111111111';   // owner uuid

describe('mapVenueRow', () => {
  const src = {
    id: VU, name: '  Skyline Rooftop ', type: 'lounge', city: ' Pretoria ', address: '1 Main Rd',
    lat: -25.75, lng: 28.19, description: 'best views', logo_url: 'https://cdn/l.png',
    cover_url: 'https://cdn/c.png', photos: ['a', 'b', 3], music_genres: ['Amapiano'],
    hours: { fri: '20:00-04:00' }, phone: '011', email: 'x@y.z', social_links: { ig: '@sky' },
    owner_id: OU, vibe_score: 42, follower_count: 100, verified: true,
    verification_type: 'official', featured: true, subscription_tier: 'premium',
  };
  const m = mapVenueRow(src);

  it('maps + trims + preserves the uuid', () => {
    expect(m.ok).toBe(true);
    expect(m.keepUuid).toBe(true);
    expect(m.venueId).toBe(VU.toLowerCase());
    expect(m.ownerLegacyId).toBe(OU);
    expect(m.venue.name).toBe('Skyline Rooftop');
    expect(m.venue.city).toBe('Pretoria');
  });

  it('aliases media columns and coerces arrays/objects/numbers', () => {
    expect(m.venue.logo_path).toBe('https://cdn/l.png');
    expect(m.venue.cover_path).toBe('https://cdn/c.png');
    expect(m.venue.photos).toEqual(['a', 'b']);       // non-strings dropped
    expect(m.venue.hours).toEqual({ fri: '20:00-04:00' });
    expect(m.venue.lat).toBe(-25.75);
    expect(m.venue.vibe_score).toBe(42);
    expect(m.venue.follower_count).toBe(100);
  });

  it('carries the server-controlled venue state faithfully (service-role migration)', () => {
    expect(m.venue.verified).toBe(true);
    expect(m.venue.verification_type).toBe('official');
    expect(m.venue.featured).toBe(true);
    expect(m.venue.subscription_tier).toBe('premium');
  });

  it('never emits a column outside VENUE_COLUMNS', () => {
    expect(Object.keys(m.venue).sort()).toEqual([...VENUE_COLUMNS].sort());
    expect(m.venue).not.toHaveProperty('id');
    expect(m.venue).not.toHaveProperty('business_id');
    expect(m.venue).not.toHaveProperty('owner_id');
  });

  it('clamps an unknown type / tier and out-of-range coords', () => {
    const v = mapVenueRow({ id: VU, name: 'X', city: 'Y', owner_id: OU, type: 'stadium', subscription_tier: 'gold', lat: 999, lng: -999 }).venue;
    expect(v.type).toBe('club');
    expect(v.subscription_tier).toBe('free');
    expect(v.lat).toBe(null);
    expect(v.lng).toBe(null);
    expect(v.timezone).toBe('Africa/Johannesburg');
  });

  it('rejects missing name / city / owner', () => {
    expect(mapVenueRow({ id: VU, city: 'Y', owner_id: OU }).reason).toBe('missing-name');
    expect(mapVenueRow({ id: VU, name: 'X', owner_id: OU }).reason).toBe('missing-city');
    expect(mapVenueRow({ id: VU, name: 'X', city: 'Y' }).reason).toBe('missing-owner');
  });

  it('a non-uuid legacy id → venueId null (generated at load)', () => {
    const r = mapVenueRow({ id: 'venue-legacy-7', name: 'X', city: 'Y', owner_id: OU });
    expect(r.keepUuid).toBe(false);
    expect(r.venueId).toBe(null);
    expect(r.legacyId).toBe('venue-legacy-7');
  });
});

describe('resolveOwner', () => {
  const idx = new Map([['11111111-1111-4111-8111-111111111111', 'AUTH-1'], ['legacy-x', 'AUTH-2']]);
  it('resolves by auth id or legacy id (case-insensitive), else null', () => {
    expect(resolveOwner(OU, idx)).toBe('AUTH-1');
    expect(resolveOwner('LEGACY-X', idx)).toBe('AUTH-2');
    expect(resolveOwner('nope', idx)).toBe(null);
    expect(resolveOwner(null, idx)).toBe(null);
  });
});

describe('analyzeVenues', () => {
  const idx = new Map([[OU.toLowerCase(), 'AUTH-1']]);
  const list = [
    { id: VU, name: 'A', city: 'JHB', owner_id: OU },
    { id: 'a1b2c3d4-e5f6-4a7b-8c9d-000000000002', name: 'B', city: 'CPT', owner_id: 'unknown-owner' },
    { id: 'not-a-uuid', name: 'C', city: 'DBN', owner_id: OU },
    { id: VU, name: 'dup', city: 'PTA', owner_id: OU },
    { id: 'x', name: '', city: 'Z', owner_id: OU },
  ];
  const a = analyzeVenues(list, idx);

  it('reports the counts the runbook needs', () => {
    expect(a.base44VenueCount).toBe(5);
    expect(a.mappableVenueCount).toBe(4);      // the empty-name row drops
    expect(a.unmappable).toHaveLength(1);
    expect(a.missingOwner.map((m) => m.ownerLegacyId)).toEqual(['unknown-owner']);
    expect(a.remapped.map((r) => r.legacyId)).toEqual(['not-a-uuid']);
    expect(a.duplicateIds).toEqual([{ id: VU, count: 2 }]);
    expect(a.version).toBe(VENUE_MIGRATION_VERSION);
  });
});
