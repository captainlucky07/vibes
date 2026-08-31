import { describe, it, expect } from 'vitest';
import {
  mapCheckInRow, analyzeCheckIns, CHECKIN_COLUMNS, CHECKIN_MIGRATION_VERSION,
} from '../lib/checkins.mjs';

const CU = 'dddddddd-1111-4111-8111-111111111111'; // checkin uuid (any)
const UU = '11111111-1111-4111-8111-111111111111'; // user uuid
const VU = 'cccccccc-1111-4111-8111-111111111111'; // venue uuid
const EU = 'eeeeeeee-1111-4111-8111-111111111111'; // event uuid

describe('mapCheckInRow', () => {
  const src = {
    id: CU, user_id: UU, user_name: '  Kea M  ', venue_id: VU, venue_name: 'Skyline',
    event_id: EU, verified: true, method: 'geo', lat: -26.2, lng: 28.04,
    coins_awarded: 10, created_date: '2026-05-01T22:00:00.000Z',
  };
  const m = mapCheckInRow(src);

  it('maps, preserves uuid + created_at, keeps denormalised names, carries refs for the engine', () => {
    expect(m.ok).toBe(true);
    expect(m.rowId).toBe(CU.toLowerCase());
    expect(m.userLegacyId).toBe(UU);
    expect(m.venueLegacyId).toBe(VU);
    expect(m.eventLegacyId).toBe(EU);
    expect(m.row.user_name).toBe('Kea M');
    expect(m.row.venue_name).toBe('Skyline');
    expect(m.row.verified).toBe(true);
    expect(m.row.method).toBe('geo');
    expect(m.row.lat).toBe(-26.2);
    expect(m.row.coins_awarded).toBe(10);
    expect(m.createdAt).toBe('2026-05-01T22:00:00.000Z');
    expect(Object.keys(m.row).sort()).toEqual(CHECKIN_COLUMNS.slice().sort());
  });

  it('unknown method → manual; out-of-range lat/lng → null; negative coins → 0', () => {
    const x = mapCheckInRow({ id: CU, user_id: UU, venue_id: VU, method: 'nfc', lat: 999, lng: -999, coins_awarded: -5 });
    expect(x.row.method).toBe('manual');
    expect(x.row.lat).toBe(null);
    expect(x.row.lng).toBe(null);
    expect(x.row.coins_awarded).toBe(0);
  });

  it('requires user_id + venue_id', () => {
    expect(mapCheckInRow({ id: CU, venue_id: VU }).reason).toBe('missing-user');
    expect(mapCheckInRow({ id: CU, user_id: UU }).reason).toBe('missing-venue');
  });

  it('a non-uuid legacy id → rowId null', () => {
    const r = mapCheckInRow({ id: 'checkin-9', user_id: UU, venue_id: VU });
    expect(r.keepUuid).toBe(false);
    expect(r.rowId).toBe(null);
  });
});

describe('analyzeCheckIns', () => {
  const ctx = {
    authIdIndex: new Map([[UU.toLowerCase(), UU]]),
    venueIds: new Set([VU.toLowerCase()]),
    eventIds: new Set(),
  };
  const a = analyzeCheckIns([
    { id: CU, user_id: UU, venue_id: VU, coins_awarded: 10 },
    { id: 'dddddddd-2222-4222-8222-222222222222', user_id: 'nope', venue_id: VU },
    { id: 'dddddddd-3333-4333-8333-333333333333', user_id: UU, venue_id: 'cccccccc-9999-4999-8999-999999999999' },
    { id: 'dddddddd-4444-4444-8444-444444444444', user_id: UU, venue_id: VU, event_id: EU },
    { id: 'not-uuid', user_id: UU, venue_id: VU },
    { id: 'x', venue_id: VU },
  ], ctx);

  it('reports the counts the runbook needs', () => {
    expect(a.version).toBe(CHECKIN_MIGRATION_VERSION);
    expect(a.count).toBe(6);
    expect(a.mappable).toBe(5);
    expect(a.rewardBearing).toBe(1);
    expect(a.unmappable).toHaveLength(1);
    expect(a.missingUser.map((m) => m.userLegacyId)).toEqual(['nope']);
    expect(a.missingVenue).toHaveLength(1);
    expect(a.missingEvent).toEqual([{ legacyId: 'dddddddd-4444-4444-8444-444444444444', eventLegacyId: EU }]);
    expect(a.remapped.map((r) => r.legacyId)).toEqual(['not-uuid']);
  });
});
