import { describe, it, expect } from 'vitest';
import {
  mapArtistRow, mapPromoterRow, mapStaffRow, mapEventArtistRow,
  analyzeArtistsExport, newestFirst,
  ARTIST_COLUMNS, PROMOTER_COLUMNS, STAFF_COLUMNS, EVENT_ARTIST_COLUMNS,
  ARTIST_MIGRATION_VERSION,
} from '../lib/artists.mjs';

const AU = 'aaaaaaaa-1111-4111-8111-111111111111'; // artist uuid
const UU = '11111111-1111-4111-8111-111111111111'; // user uuid
const VU = 'cccccccc-1111-4111-8111-111111111111'; // venue uuid
const EU = 'eeeeeeee-1111-4111-8111-111111111111'; // event uuid

describe('mapArtistRow', () => {
  const src = {
    id: AU, stage_name: '  DJ Nova  ', real_name: 'Nomsa', user_id: UU,
    bio: 'bass', city: 'Cape Town', genres: ['Amapiano', 1, 'House'],
    photo_url: 'https://cdn/p.png', cover_url: 'https://cdn/c.png',
    social_links: { ig: '@nova' }, sample_links: ['sc/a', 2, 'sc/b'],
    verified: true, verification_type: 'id', verification_status: 'verified',
    account_status: 'active', admin_feedback: 'ok', follower_count: 1200,
    created_date: '2026-03-01T09:00:00.000Z',
  };
  const m = mapArtistRow(src);

  it('maps + trims + preserves the uuid + aliases photo/cover', () => {
    expect(m.ok).toBe(true);
    expect(m.keepUuid).toBe(true);
    expect(m.rowId).toBe(AU.toLowerCase());
    expect(m.userLegacyId).toBe(UU);
    expect(m.row.stage_name).toBe('DJ Nova');
    expect(m.row.photo_path).toBe('https://cdn/p.png');
    expect(m.row.cover_path).toBe('https://cdn/c.png');
    expect(m.row.genres).toEqual(['Amapiano', 'House']);
    expect(m.row.sample_links).toEqual(['sc/a', 'sc/b']);
    expect(m.row.verification_status).toBe('verified');
    expect(m.row.follower_count).toBe(1200);
    expect(m.createdAt).toBe('2026-03-01T09:00:00.000Z');
  });

  it('drops verification_type + notes it; folds account_status=suspended', () => {
    expect(m.notes.join(' ')).toMatch(/verification_type dropped/);
    expect(m.row).not.toHaveProperty('verified');
    expect(m.row).not.toHaveProperty('verification_type');
    const susp = mapArtistRow({ id: AU, stage_name: 'X', user_id: UU, account_status: 'suspended', verification_status: 'verified' });
    expect(susp.row.verification_status).toBe('suspended');
    expect(susp.notes.join(' ')).toMatch(/account_status=suspended folded/);
  });

  it('emits only ARTIST_COLUMNS (+ nothing server-owned)', () => {
    expect(Object.keys(m.row).sort()).toEqual(ARTIST_COLUMNS.slice().sort());
    expect(m.row).not.toHaveProperty('id');
    expect(m.row).not.toHaveProperty('user_id');
    expect(m.row).not.toHaveProperty('created_at');
  });

  it('unknown verification_status → none; missing stage_name / user → rejected', () => {
    expect(mapArtistRow({ id: AU, stage_name: 'X', user_id: UU, verification_status: 'weird' }).row.verification_status).toBe('none');
    expect(mapArtistRow({ id: AU, user_id: UU }).reason).toBe('missing-stage_name');
    expect(mapArtistRow({ id: AU, stage_name: 'X' }).reason).toBe('missing-user');
  });

  it('a non-uuid legacy id → rowId null (generated at load)', () => {
    const r = mapArtistRow({ id: 'artist-9', stage_name: 'X', user_id: UU });
    expect(r.keepUuid).toBe(false);
    expect(r.rowId).toBe(null);
  });
});

describe('mapPromoterRow', () => {
  const m = mapPromoterRow({
    id: AU, user_id: UU, organization_name: ' Neon Nights ', bio: 'events',
    city: 'JHB', contact_email: 'x@y.z', website: 'neon.co', photo_url: 'https://cdn/x',
    social_links: { fb: 'neon' }, verification_status: 'pending',
  });
  it('maps + notes the photo_url schema gap', () => {
    expect(m.ok).toBe(true);
    expect(m.row.organization_name).toBe('Neon Nights');
    expect(m.notes.join(' ')).toMatch(/photo_url dropped/);
    expect(Object.keys(m.row).sort()).toEqual(PROMOTER_COLUMNS.slice().sort());
  });
  it('requires organization_name + user', () => {
    expect(mapPromoterRow({ id: AU, user_id: UU }).reason).toBe('missing-organization_name');
    expect(mapPromoterRow({ id: AU, organization_name: 'X' }).reason).toBe('missing-user');
  });
});

describe('mapStaffRow', () => {
  const m = mapStaffRow({
    id: AU, user_id: UU, full_name: ' Thabo M ', bio: 'bar', experience_years: 4,
    specialties: ['cocktails', 3], city: 'PTA', photo_url: 'https://cdn/s',
    venue_id: VU, venue_name: 'Skylight', association_status: 'approved',
    approved_by: '22222222-2222-4222-8222-222222222222', approved_at: '2026-02-02T02:02:00.000Z',
    verification_status: 'verified', created_date: '2026-01-01T00:00:00.000Z',
  });
  it('maps, carries venue/approved refs for the engine, drops venue_name', () => {
    expect(m.ok).toBe(true);
    expect(m.row.full_name).toBe('Thabo M');
    expect(m.row.photo_path).toBe('https://cdn/s');
    expect(m.row.specialties).toEqual(['cocktails']);
    expect(m.row.association_status).toBe('approved');
    expect(m.venueLegacyId).toBe(VU);
    expect(m.approvedByLegacyId).toBe('22222222-2222-4222-8222-222222222222');
    expect(m.approvedAt).toBe('2026-02-02T02:02:00.000Z');
    expect(Object.keys(m.row).sort()).toEqual(STAFF_COLUMNS.slice().sort());
    expect(m.row).not.toHaveProperty('venue_name');
    expect(m.row).not.toHaveProperty('venue_id');
  });
  it('requires full_name + user', () => {
    expect(mapStaffRow({ id: AU, user_id: UU }).reason).toBe('missing-full_name');
    expect(mapStaffRow({ id: AU, full_name: 'X' }).reason).toBe('missing-user');
  });
});

describe('mapEventArtistRow', () => {
  const m = mapEventArtistRow({
    id: AU, event_id: EU, artist_id: AU, artist_name: 'DJ Nova', status: 'confirmed',
    role: 'performer', requested_at: '2026-05-01T10:00:00.000Z', responded_at: '2026-05-02T10:00:00.000Z',
    created_by_id: UU, created_date: '2026-05-01T09:00:00.000Z',
  });
  it('maps status, defaults billing for an unknown role + notes it, drops artist_name', () => {
    expect(m.ok).toBe(true);
    expect(m.row.status).toBe('confirmed');
    expect(m.row.billing).toBe('support');
    expect(m.notes.join(' ')).toMatch(/role=performer not an ea_billing/);
    expect(Object.keys(m.row).sort()).toEqual(EVENT_ARTIST_COLUMNS.slice().sort());
    expect(m.eventLegacyId).toBe(EU);
    expect(m.artistLegacyId).toBe(AU);
    expect(m.requestedByLegacyId).toBe(UU);
    expect(m.requestedAt).toBe('2026-05-01T10:00:00.000Z');
  });
  it('keeps a real ea_billing word; unknown status → pending; requires event + artist', () => {
    expect(mapEventArtistRow({ id: AU, event_id: EU, artist_id: AU, role: 'headliner' }).row.billing).toBe('headliner');
    expect(mapEventArtistRow({ id: AU, event_id: EU, artist_id: AU, status: 'weird' }).row.status).toBe('pending');
    expect(mapEventArtistRow({ id: AU, artist_id: AU }).reason).toBe('missing-event');
    expect(mapEventArtistRow({ id: AU, event_id: EU }).reason).toBe('missing-artist');
  });
});

describe('newestFirst', () => {
  it('orders plans by createdMs descending (dedup keeps the newest)', () => {
    const plans = [
      { legacyId: 'a', createdMs: 100 },
      { legacyId: 'b', createdMs: 300 },
      { legacyId: 'c', createdMs: 200 },
    ];
    expect(newestFirst(plans).map((p) => p.legacyId)).toEqual(['b', 'c', 'a']);
  });
});

describe('analyzeArtistsExport', () => {
  const authIdIndex = new Map([[UU.toLowerCase(), UU]]);
  const venueIds = new Set([VU.toLowerCase()]);
  const eventIds = new Set([EU.toLowerCase()]);
  const a = analyzeArtistsExport({
    artists: [
      { id: AU, stage_name: 'A', user_id: UU },
      { id: 'aaaaaaaa-2222-4222-8222-222222222222', stage_name: 'B', user_id: 'nope-user' },
      { id: 'not-uuid', stage_name: 'C', user_id: UU },
      { id: 'x', stage_name: '', user_id: UU },
    ],
    staff: [{ id: AU, full_name: 'S', user_id: UU, venue_id: 'cccccccc-9999-4999-8999-999999999999' }],
    eventArtists: [{ id: AU, event_id: 'eeeeeeee-9999-4999-8999-999999999999', artist_id: AU }],
  }, { authIdIndex, venueIds, eventIds });

  it('reports per-entity counts the runbook needs', () => {
    expect(a.version).toBe(ARTIST_MIGRATION_VERSION);
    expect(a.artists.count).toBe(4);
    expect(a.artists.mappable).toBe(3);
    expect(a.artists.unmappable).toHaveLength(1);
    expect(a.artists.missingUser.map((m) => m.userLegacyId)).toEqual(['nope-user']);
    expect(a.artists.remapped.map((r) => r.legacyId)).toEqual(['not-uuid']);
    // two mappable artist rows resolve to the same user UU
    expect(a.artists.duplicateUsers).toEqual([{ user: UU, count: 2 }]);
    expect(a.staff.missingParent).toEqual([{ legacyId: AU, kind: 'venue', ref: 'cccccccc-9999-4999-8999-999999999999' }]);
    expect(a.eventArtists.missingParent).toEqual([{ legacyId: AU, kind: 'event', ref: 'eeeeeeee-9999-4999-8999-999999999999' }]);
  });
});
