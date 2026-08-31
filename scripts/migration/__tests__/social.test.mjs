import { describe, it, expect } from 'vitest';
import {
  mapFollowRow, analyzeFollows, resolveTarget, newestFirst as followsNewest,
  FOLLOW_MIGRATION_VERSION,
} from '../lib/follows.mjs';
import {
  mapReviewRow, analyzeReviews, REVIEW_COLUMNS, REVIEW_MIGRATION_VERSION,
} from '../lib/reviews.mjs';

const FU = 'ffffffff-1111-4111-8111-111111111111'; // follow uuid
const UU = '11111111-1111-4111-8111-111111111111'; // user uuid
const VU = 'cccccccc-1111-4111-8111-111111111111'; // venue uuid
const AU = 'aaaaaaaa-1111-4111-8111-111111111111'; // artist uuid
const EU = 'eeeeeeee-1111-4111-8111-111111111111'; // event uuid

/* ------------------------------------------------------------------ follows */

describe('mapFollowRow', () => {
  const m = mapFollowRow({
    id: FU, follower_id: UU, target_type: 'venue', target_id: VU,
    created_date: '2026-04-01T10:00:00.000Z',
  });
  it('maps + preserves the uuid + picks the typed column', () => {
    expect(m.ok).toBe(true);
    expect(m.keepUuid).toBe(true);
    expect(m.rowId).toBe(FU.toLowerCase());
    expect(m.followerLegacyId).toBe(UU);
    expect(m.targetType).toBe('venue');
    expect(m.targetColumn).toBe('venue_id');
    expect(m.targetLegacyId).toBe(VU);
    expect(m.createdAt).toBe('2026-04-01T10:00:00.000Z');
  });
  it('picks the right column for each target_type', () => {
    expect(mapFollowRow({ id: FU, follower_id: UU, target_type: 'artist', target_id: AU }).targetColumn).toBe('artist_id');
    expect(mapFollowRow({ id: FU, follower_id: UU, target_type: 'event', target_id: EU }).targetColumn).toBe('event_id');
    expect(mapFollowRow({ id: FU, follower_id: UU, target_type: 'user', target_id: UU }).targetColumn).toBe('target_user_id');
  });
  it('rejects a bad/missing target_type, missing follower, missing target', () => {
    expect(mapFollowRow({ id: FU, follower_id: UU, target_type: 'city', target_id: VU }).reason).toMatch(/bad-target_type/);
    expect(mapFollowRow({ id: FU, follower_id: UU, target_id: VU }).reason).toMatch(/bad-target_type/);
    expect(mapFollowRow({ id: FU, target_type: 'venue', target_id: VU }).reason).toBe('missing-follower');
    expect(mapFollowRow({ id: FU, follower_id: UU, target_type: 'venue' }).reason).toBe('missing-target');
  });
  it('a non-uuid legacy id → rowId null', () => {
    const r = mapFollowRow({ id: 'follow-9', follower_id: UU, target_type: 'venue', target_id: VU });
    expect(r.keepUuid).toBe(false);
    expect(r.rowId).toBe(null);
  });
});

describe('resolveTarget', () => {
  const ctx = {
    venueIds: new Set([VU.toLowerCase()]),
    eventIds: new Set([EU.toLowerCase()]),
    artistIds: new Map([[AU.toLowerCase(), AU]]),
    authIdIndex: new Map([[UU.toLowerCase(), UU]]),
  };
  it('resolves per type, else null', () => {
    expect(resolveTarget(mapFollowRow({ id: FU, follower_id: UU, target_type: 'venue', target_id: VU }), ctx)).toBe(VU.toLowerCase());
    expect(resolveTarget(mapFollowRow({ id: FU, follower_id: UU, target_type: 'artist', target_id: AU }), ctx)).toBe(AU);
    expect(resolveTarget(mapFollowRow({ id: FU, follower_id: UU, target_type: 'event', target_id: EU }), ctx)).toBe(EU.toLowerCase());
    expect(resolveTarget(mapFollowRow({ id: FU, follower_id: UU, target_type: 'user', target_id: UU }), ctx)).toBe(UU);
    expect(resolveTarget(mapFollowRow({ id: FU, follower_id: UU, target_type: 'venue', target_id: 'cccccccc-9999-4999-8999-999999999999' }), ctx)).toBe(null);
  });
});

describe('newestFirst', () => {
  it('orders plans by createdMs descending', () => {
    const p = [{ legacyId: 'a', createdMs: 1 }, { legacyId: 'b', createdMs: 3 }, { legacyId: 'c', createdMs: 2 }];
    expect(followsNewest(p).map((x) => x.legacyId)).toEqual(['b', 'c', 'a']);
  });
});

describe('analyzeFollows', () => {
  const ctx = {
    authIdIndex: new Map([[UU.toLowerCase(), UU]]),
    venueIds: new Set([VU.toLowerCase()]),
    eventIds: new Set(),
    artistIds: new Map(),
  };
  const a = analyzeFollows([
    { id: FU, follower_id: UU, target_type: 'venue', target_id: VU },
    { id: 'ffffffff-2222-4222-8222-222222222222', follower_id: 'nope', target_type: 'venue', target_id: VU },
    { id: 'ffffffff-3333-4333-8333-333333333333', follower_id: UU, target_type: 'artist', target_id: AU },
    { id: 'not-uuid', follower_id: UU, target_type: 'venue', target_id: VU },
    { id: 'x', follower_id: UU, target_type: 'bad', target_id: VU },
  ], ctx);
  it('reports the counts the runbook needs', () => {
    expect(a.version).toBe(FOLLOW_MIGRATION_VERSION);
    expect(a.count).toBe(5);
    expect(a.mappable).toBe(4);
    expect(a.unmappable).toHaveLength(1);
    expect(a.missingFollower.map((m) => m.followerLegacyId)).toEqual(['nope']);
    expect(a.missingTarget.map((m) => m.targetType)).toEqual(['artist']); // artist not in artistIds
    expect(a.remapped.map((r) => r.legacyId)).toEqual(['not-uuid']);
    // FU and 'not-uuid' both resolve to (UU, venue, VU)
    expect(a.duplicateFollows).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ reviews */

describe('mapReviewRow', () => {
  const m = mapReviewRow({
    id: FU, user_id: UU, user_name: 'Kea', venue_id: VU, rating: 5, text: '  great spot  ',
    status: 'hidden', created_date: '2026-03-01T09:00:00.000Z',
  });
  it('maps text->body, drops user_name, preserves status + uuid + created_at', () => {
    expect(m.ok).toBe(true);
    expect(m.rowId).toBe(FU.toLowerCase());
    expect(m.authorLegacyId).toBe(UU);
    expect(m.venueLegacyId).toBe(VU);
    expect(m.row.body).toBe('great spot');
    expect(m.row.rating).toBe(5);
    expect(m.row.status).toBe('hidden');
    expect(m.row).not.toHaveProperty('user_name');
    expect(Object.keys(m.row).sort()).toEqual(REVIEW_COLUMNS.slice().sort());
    expect(m.createdAt).toBe('2026-03-01T09:00:00.000Z');
  });
  it('a non-integer / out-of-range rating is unmappable — never rounded', () => {
    expect(mapReviewRow({ id: FU, user_id: UU, venue_id: VU, rating: 4.5 }).reason).toBe('bad-rating:4.5');
    expect(mapReviewRow({ id: FU, user_id: UU, venue_id: VU, rating: 0 }).reason).toBe('bad-rating:0');
    expect(mapReviewRow({ id: FU, user_id: UU, venue_id: VU, rating: 6 }).reason).toBe('bad-rating:6');
    expect(mapReviewRow({ id: FU, user_id: UU, venue_id: VU, rating: 'x' }).reason).toBe('bad-rating:x');
  });
  it('unknown status → active; requires author + venue', () => {
    expect(mapReviewRow({ id: FU, user_id: UU, venue_id: VU, rating: 3, status: 'weird' }).row.status).toBe('active');
    expect(mapReviewRow({ id: FU, venue_id: VU, rating: 3 }).reason).toBe('missing-author');
    expect(mapReviewRow({ id: FU, user_id: UU, rating: 3 }).reason).toBe('missing-venue');
  });
});

describe('analyzeReviews', () => {
  const ctx = { authIdIndex: new Map([[UU.toLowerCase(), UU]]), venueIds: new Set([VU.toLowerCase()]) };
  const a = analyzeReviews([
    { id: FU, user_id: UU, venue_id: VU, rating: 5, text: 'a' },
    { id: 'ffffffff-2222-4222-8222-222222222222', user_id: 'nope', venue_id: VU, rating: 4 },
    { id: 'ffffffff-3333-4333-8333-333333333333', user_id: UU, venue_id: 'cccccccc-9999-4999-8999-999999999999', rating: 4 },
    { id: 'not-uuid', user_id: UU, venue_id: VU, rating: 2, text: 'b' },
    { id: 'x', user_id: UU, venue_id: VU, rating: 12 },
  ], ctx);
  it('reports the counts the runbook needs', () => {
    expect(a.version).toBe(REVIEW_MIGRATION_VERSION);
    expect(a.count).toBe(5);
    expect(a.mappable).toBe(4);
    expect(a.unmappable.map((u) => u.reason)).toEqual(['bad-rating:12']);
    expect(a.missingAuthor.map((m) => m.authorLegacyId)).toEqual(['nope']);
    expect(a.missingVenue).toHaveLength(1);
    expect(a.remapped.map((r) => r.legacyId)).toEqual(['not-uuid']);
    // FU + 'not-uuid' → same (venue, author)
    expect(a.duplicateReviews).toHaveLength(1);
  });
});
