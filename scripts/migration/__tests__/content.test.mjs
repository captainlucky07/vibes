import { describe, it, expect } from 'vitest';
import { mapPostRow, analyzePosts, POST_COLUMNS, POST_MIGRATION_VERSION } from '../lib/posts.mjs';
import { mapCommentRow, analyzeComments, COMMENT_COLUMNS, COMMENT_MIGRATION_VERSION } from '../lib/comments.mjs';
import { mapLikeRow, analyzeLikes, newestFirst, LIKE_MIGRATION_VERSION } from '../lib/likes.mjs';

const PU = 'dddddddd-1111-4111-8111-111111111111'; // post uuid
const UU = '11111111-1111-4111-8111-111111111111'; // user uuid
const VU = 'cccccccc-1111-4111-8111-111111111111'; // venue uuid
const EU = 'eeeeeeee-1111-4111-8111-111111111111'; // event uuid

/* ------------------------------------------------------------------ posts */

describe('mapPostRow', () => {
  const src = {
    id: PU, user_id: UU, user_name: '  Kea M  ', user_avatar: 'https://cdn/a.png',
    type: 'video', media_url: 'https://media.base44.com/x.mp4', caption: '  night out  ',
    venue_id: VU, venue_name: 'Skyline', event_id: EU, event_name: 'Fri',
    artist_tags: ['dj-x', 1], likes_count: 12, comments_count: 3, status: 'active',
    created_date: '2026-04-01T20:00:00.000Z',
  };
  const m = mapPostRow(src);

  it('maps, preserves uuid, aliases author + media, maps type→media_kind', () => {
    expect(m.ok).toBe(true);
    expect(m.rowId).toBe(PU.toLowerCase());
    expect(m.authorLegacyId).toBe(UU);
    expect(m.venueLegacyId).toBe(VU);
    expect(m.eventLegacyId).toBe(EU);
    expect(m.row.author_name).toBe('Kea M');
    expect(m.row.author_avatar).toBe('https://cdn/a.png');
    expect(m.row.media_kind).toBe('video');
    expect(m.row.media_path).toBe('https://media.base44.com/x.mp4'); // preserved verbatim
    expect(m.row.caption).toBe('night out');
    expect(m.row.artist_tags).toEqual(['dj-x']);
    expect(m.row.likes_count).toBe(12);
    expect(m.createdAt).toBe('2026-04-01T20:00:00.000Z');
  });

  it('checkin → media_kind none; drops venue_name/event_name + notes', () => {
    const c = mapPostRow({ id: PU, user_id: UU, type: 'checkin', venue_name: 'X', event_name: 'Y' });
    expect(c.row.media_kind).toBe('none');
    expect(c.notes.join(' ')).toMatch(/venue_name dropped/);
    expect(c.notes.join(' ')).toMatch(/event_name dropped/);
    expect(Object.keys(c.row).sort()).toEqual(POST_COLUMNS.slice().sort());
  });

  it('unknown type → photo; unknown status → active; missing user → rejected', () => {
    expect(mapPostRow({ id: PU, user_id: UU, type: 'gif' }).row.media_kind).toBe('photo');
    expect(mapPostRow({ id: PU, user_id: UU, status: 'weird' }).row.status).toBe('active');
    expect(mapPostRow({ id: PU }).reason).toBe('missing-user');
  });

  it('a non-uuid legacy id → rowId null', () => {
    const r = mapPostRow({ id: 'post-9', user_id: UU });
    expect(r.keepUuid).toBe(false);
    expect(r.rowId).toBe(null);
  });
});

describe('analyzePosts', () => {
  const ctx = {
    authIdIndex: new Map([[UU.toLowerCase(), UU]]),
    venueIds: new Set([VU.toLowerCase()]),
    eventIds: new Set(),
  };
  const a = analyzePosts([
    { id: PU, user_id: UU, caption: 'a', venue_id: VU },
    { id: 'dddddddd-2222-4222-8222-222222222222', user_id: 'nope', caption: 'b' },
    { id: 'dddddddd-3333-4333-8333-333333333333', user_id: UU, caption: 'c', event_id: EU },
    { id: 'not-uuid', user_id: UU, caption: 'd' },
    { id: 'x', caption: 'no user' },
  ], ctx);
  it('reports the counts the runbook needs', () => {
    expect(a.version).toBe(POST_MIGRATION_VERSION);
    expect(a.count).toBe(5);
    expect(a.mappable).toBe(4);
    expect(a.unmappable).toHaveLength(1);
    expect(a.missingAuthor.map((m) => m.authorLegacyId)).toEqual(['nope']);
    expect(a.missingParent).toEqual([{ legacyId: 'dddddddd-3333-4333-8333-333333333333', kind: 'event', ref: EU }]);
    expect(a.remapped.map((r) => r.legacyId)).toEqual(['not-uuid']);
  });
});

/* --------------------------------------------------------------- comments */

describe('mapCommentRow', () => {
  const m = mapCommentRow({ id: PU, post_id: PU, user_id: UU, user_name: 'Kea', text: '  fire  ', status: 'active' });
  it('maps text→body, keeps refs, drops user_name', () => {
    expect(m.ok).toBe(true);
    expect(m.postLegacyId).toBe(PU);
    expect(m.authorLegacyId).toBe(UU);
    expect(m.row.body).toBe('fire');
    expect(m.row.status).toBe('active');
    expect(Object.keys(m.row).sort()).toEqual(COMMENT_COLUMNS.slice().sort());
  });
  it('requires post + user + text; unknown status → active', () => {
    expect(mapCommentRow({ id: PU, user_id: UU, text: 'x' }).reason).toBe('missing-post');
    expect(mapCommentRow({ id: PU, post_id: PU, text: 'x' }).reason).toBe('missing-user');
    expect(mapCommentRow({ id: PU, post_id: PU, user_id: UU }).reason).toBe('missing-text');
    expect(mapCommentRow({ id: PU, post_id: PU, user_id: UU, text: 'x', status: 'weird' }).row.status).toBe('active');
  });
});

describe('analyzeComments', () => {
  const ctx = { authIdIndex: new Map([[UU.toLowerCase(), UU]]), postIds: new Set([PU.toLowerCase()]) };
  const a = analyzeComments([
    { id: PU, post_id: PU, user_id: UU, text: 'a' },
    { id: 'dddddddd-2222-4222-8222-222222222222', post_id: 'dddddddd-9999-4999-8999-999999999999', user_id: UU, text: 'b' },
    { id: 'dddddddd-3333-4333-8333-333333333333', post_id: PU, user_id: 'nope', text: 'c' },
  ], ctx);
  it('reports missing post / author', () => {
    expect(a.version).toBe(COMMENT_MIGRATION_VERSION);
    expect(a.mappable).toBe(3);
    expect(a.missingPost).toHaveLength(1);
    expect(a.missingAuthor.map((m) => m.authorLegacyId)).toEqual(['nope']);
  });
});

/* ------------------------------------------------------------------ likes */

describe('mapLikeRow + analyzeLikes', () => {
  it('maps, drops the Base44 id (composite PK), requires user + post', () => {
    const m = mapLikeRow({ id: PU, user_id: UU, post_id: PU, created_date: '2026-05-01T00:00:00.000Z' });
    expect(m.ok).toBe(true);
    expect(m.userLegacyId).toBe(UU);
    expect(m.postLegacyId).toBe(PU);
    expect(m.createdAt).toBe('2026-05-01T00:00:00.000Z');
    expect(mapLikeRow({ post_id: PU }).reason).toBe('missing-user');
    expect(mapLikeRow({ user_id: UU }).reason).toBe('missing-post');
  });
  it('newestFirst orders by createdMs desc', () => {
    const p = [{ legacyId: 'a', createdMs: 1 }, { legacyId: 'b', createdMs: 5 }, { legacyId: 'c', createdMs: 3 }];
    expect(newestFirst(p).map((x) => x.legacyId)).toEqual(['b', 'c', 'a']);
  });
  it('analyzeLikes reports duplicates + missing parents', () => {
    const ctx = { authIdIndex: new Map([[UU.toLowerCase(), UU]]), postIds: new Set([PU.toLowerCase()]) };
    const a = analyzeLikes([
      { id: 'l1', user_id: UU, post_id: PU },
      { id: 'l2', user_id: UU, post_id: PU },
      { id: 'l3', user_id: 'nope', post_id: PU },
      { id: 'l4', user_id: UU, post_id: 'dddddddd-9999-4999-8999-999999999999' },
    ], ctx);
    expect(a.version).toBe(LIKE_MIGRATION_VERSION);
    expect(a.mappable).toBe(4);
    expect(a.duplicateLikes).toHaveLength(1);
    expect(a.missingUser).toHaveLength(1);
    expect(a.missingPost).toHaveLength(1);
  });
});
