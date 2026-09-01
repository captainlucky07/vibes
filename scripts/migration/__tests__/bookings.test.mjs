import { describe, it, expect } from 'vitest';
import {
  mapBookingRow, analyzeBookings, generateReference,
  BOOKING_COLUMNS, BOOKING_MIGRATION_VERSION,
} from '../lib/bookings.mjs';

const BID = 'bbbbbbbb-1111-4111-8111-111111111111'; // booking uuid
const VID = 'cccccccc-1111-4111-8111-111111111111'; // venue uuid
const EID = 'eeeeeeee-1111-4111-8111-111111111111'; // event uuid
const SID = 'aaaaaaaa-1111-4111-8111-111111111111'; // staff uuid
const CID = '11111111-1111-4111-8111-111111111111'; // creator uuid

describe('mapBookingRow', () => {
  const src = {
    id: BID, venue_id: VID, venue_name: 'DROP', venue_owner_id: 'DROP', event_id: EID, event_name: 'DROP',
    created_by_id: CID,
    customer_name: '  Alex  ', customer_phone: '082', customer_email: 'a@x.z',
    date: '2026-09-15', time: '22:30:00', package_name: 'VIP booth', guests: '4',
    preferred_staff_id: SID, preferred_staff_name: 'Sam', status: 'confirmed',
    reference: 'VB-ABCDE', notes: 'window table',
    created_date: '2026-08-01T09:00:00.000Z',
  };
  const m = mapBookingRow(src);

  it('maps 1:1 fields, renames date/time, coerces guests, keeps the uuid, drops denormalised fields', () => {
    expect(m.ok).toBe(true);
    expect(m.rowId).toBe(BID.toLowerCase());
    expect(m.keepUuid).toBe(true);
    expect(m.venueLegacyId).toBe(VID);
    expect(m.eventLegacyId).toBe(EID);
    expect(m.staffLegacyId).toBe(SID);
    expect(m.creatorLegacyId).toBe(CID);
    expect(m.createdAt).toBe('2026-08-01T09:00:00.000Z');
    expect(m.row).toEqual({
      customer_name: 'Alex', customer_phone: '082', customer_email: 'a@x.z',
      booking_date: '2026-09-15', booking_time: '22:30:00',
      package_name: 'VIP booth', guests: 4, preferred_staff_name: 'Sam',
      status: 'confirmed', reference: 'VB-ABCDE', notes: 'window table',
    });
    for (const k of ['venue_name', 'event_name', 'venue_owner_id', 'date', 'time']) {
      expect(m.row).not.toHaveProperty(k);
    }
    expect(Object.keys(m.row).sort()).toEqual(BOOKING_COLUMNS.slice().sort());
  });

  it('requires venue_id and a date; unknown status → pending; missing customer → Walk-in; guests floor 1', () => {
    expect(mapBookingRow({ id: BID, date: '2026-01-01' }).reason).toBe('missing-venue');
    expect(mapBookingRow({ id: BID, venue_id: VID }).reason).toBe('missing-date');
    expect(mapBookingRow({ id: BID, venue_id: VID, date: '2026-01-01', status: 'weird' }).row.status).toBe('pending');
    expect(mapBookingRow({ id: BID, venue_id: VID, date: '2026-01-01' }).row.customer_name).toBe('Walk-in');
    expect(mapBookingRow({ id: BID, venue_id: VID, date: '2026-01-01', guests: 0 }).row.guests).toBe(1);
    expect(mapBookingRow({ id: BID, venue_id: VID, date: '2026-01-01', guests: -3 }).row.guests).toBe(1);
  });

  it('a non-uuid id → rowId null; a missing reference stays null (engine generates one)', () => {
    const r = mapBookingRow({ id: 'bk_42', venue_id: VID, date: '2026-01-01' });
    expect(r.keepUuid).toBe(false);
    expect(r.rowId).toBe(null);
    expect(r.row.reference).toBe(null);
  });

  it('normalises an ISO datetime in `date` down to the calendar day', () => {
    expect(mapBookingRow({ id: BID, venue_id: VID, date: '2026-09-15T00:00:00Z' }).row.booking_date).toBe('2026-09-15');
  });
});

describe('generateReference', () => {
  it('is deterministic for a given seed and looks like a reference', () => {
    expect(generateReference('seed-1')).toBe(generateReference('seed-1'));
    expect(generateReference('seed-1')).toMatch(/^VB-MIG-[0-9A-F]{10}$/);
    expect(generateReference('seed-1')).not.toBe(generateReference('seed-2'));
  });
});

describe('analyzeBookings', () => {
  const ctx = {
    venueIds: new Set([VID.toLowerCase()]),
    eventIds: new Set([EID.toLowerCase()]),
    staffIds: new Set([SID.toLowerCase()]),
  };
  const a = analyzeBookings([
    { id: BID, venue_id: VID, date: '2026-09-15', event_id: EID, preferred_staff_id: SID, reference: 'R1' },
    { id: 'bbbbbbbb-2222-4222-8222-222222222222', venue_id: 'cccccccc-9999-4999-8999-999999999999', date: '2026-09-16', reference: 'R2' },
    { id: 'bbbbbbbb-3333-4333-8333-333333333333', venue_id: VID, date: '2026-09-17', event_id: 'eeeeeeee-9999-4999-8999-999999999999', reference: 'R3' },
    { id: 'bbbbbbbb-4444-4444-8444-444444444444', venue_id: VID, date: '2026-09-18', reference: 'R1' }, // dup ref
    { id: 'not-uuid', venue_id: VID, date: '2026-09-19' },
    { venue_id: VID }, // missing date
    { date: '2026-09-20' }, // missing venue
  ], ctx);

  it('reports the counts the runbook needs', () => {
    expect(a.version).toBe(BOOKING_MIGRATION_VERSION);
    expect(a.count).toBe(7);
    expect(a.mappable).toBe(5);
    expect(a.unmappable).toHaveLength(2); // missing-date + missing-venue
    expect(a.missingVenue.map((m) => m.venueLegacyId)).toEqual(['cccccccc-9999-4999-8999-999999999999']);
    expect(a.missingEvent).toHaveLength(1);
    expect(a.missingStaff).toHaveLength(0);
    expect(a.remapped.map((r) => r.legacyId)).toEqual(['not-uuid']);
    expect(a.duplicateRefs.map((d) => d.reference)).toEqual(['R1']);
  });
});
