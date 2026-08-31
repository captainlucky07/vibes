import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapVenueRow, migrateVenueOne } from '../lib/venues.mjs';
import { mapEventRow, migrateEventOne, loadVenueIds } from '../lib/events.mjs';
import { loadEventIds } from '../lib/artists.mjs';
import { mapPostRow, migratePostOne, loadPostIds } from '../lib/posts.mjs';
import { mapCommentRow, migrateCommentOne } from '../lib/comments.mjs';
import { mapLikeRow, migrateLikeOne, newestFirst } from '../lib/likes.mjs';
import { reconcileContent } from '../lib/reconcile-content.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);
const START = '2026-09-01T20:00:00.000Z';

describe.skipIf(!canRun)('Phase 1 Step 11 — content migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  async function seedUser() {
    const usrc = { id: crypto.randomUUID(), email: `co_${rid()}@vibes.test`, display_name: 'Content U' };
    const { plan } = mapUser(usrc);
    await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    return plan.authId;
  }
  async function seedVenue(ownerId) {
    const vr = await migrateVenueOne(admin, mapVenueRow({ id: crypto.randomUUID(), name: `V ${rid()}`, city: 'JHB', owner_id: ownerId }), {
      apply: true, authIdIndex: await listAuthIdIndex(admin), businessByOwner: new Map(),
    });
    return vr.venueId;
  }
  const pctx = async () => ({ authIdIndex: await listAuthIdIndex(admin), venueIds: await loadVenueIds(admin), eventIds: await loadEventIds(admin) });

  it('post: creates, preserves uuid + created_at, maps type + media_url verbatim; idempotent + drift', async () => {
    const authorId = await seedUser();
    const venueId = await seedVenue(await seedUser());
    const CREATED = '2026-03-01T18:00:00.000Z';
    const src = {
      id: crypto.randomUUID(), user_id: authorId, user_name: 'Kea', user_avatar: 'https://cdn/a.png',
      type: 'photo', media_url: 'https://media.base44.com/n.jpg', caption: 'v1',
      venue_id: venueId, venue_name: 'ignored', likes_count: 7, status: 'active', created_date: CREATED,
    };
    const r = await migratePostOne(admin, mapPostRow(src), { apply: true, ...(await pctx()) });
    expect(r.action).toBe('created');

    const { data: p } = await admin.from('posts').select('*').eq('id', r.rowId).single();
    expect(p.author_id).toBe(authorId);
    expect(p.author_name).toBe('Kea');
    expect(p.media_kind).toBe('photo');
    expect(p.media_path).toBe('https://media.base44.com/n.jpg'); // preserved verbatim
    expect(p.venue_id).toBe(venueId);
    expect(p.likes_count).toBe(7);
    expect(new Date(p.created_at).getTime()).toBe(Date.parse(CREATED));

    await admin.from('posts').update({ caption: 'STALE', status: 'hidden' }).eq('id', r.rowId);
    const dry = await migratePostOne(admin, mapPostRow(src), { apply: false, ...(await pctx()) });
    expect(dry.action).toBe('would-update');
    expect(dry.changed).toEqual(expect.arrayContaining(['caption', 'status']));
    const u = await migratePostOne(admin, mapPostRow(src), { apply: true, ...(await pctx()) });
    expect(u.action).toBe('updated');
    const u2 = await migratePostOne(admin, mapPostRow(src), { apply: true, ...(await pctx()) });
    expect(u2.action).toBe('unchanged');
  });

  it('post: unresolved author → skipped; unresolved venue → venue_id null + note', async () => {
    const authorId = await seedUser();
    const orphan = await migratePostOne(admin, mapPostRow({ id: crypto.randomUUID(), user_id: crypto.randomUUID(), caption: 'x' }), { apply: true, ...(await pctx()) });
    expect(orphan.action).toBe('skipped(author-unresolved)');

    const noVenue = await migratePostOne(admin, mapPostRow({ id: crypto.randomUUID(), user_id: authorId, caption: 'nv', venue_id: crypto.randomUUID() }), { apply: true, ...(await pctx()) });
    expect(noVenue.action).toBe('created');
    expect(noVenue.notes.join(' ')).toMatch(/not migrated — venue_id null/);
    const { data } = await admin.from('posts').select('venue_id').eq('id', noVenue.rowId).single();
    expect(data.venue_id).toBe(null);
  });

  it('comment: links to a migrated post; unresolved post → skipped', async () => {
    const authorId = await seedUser();
    const postAuthor = await seedUser();
    const postLegacy = crypto.randomUUID();
    await migratePostOne(admin, mapPostRow({ id: postLegacy, user_id: postAuthor, caption: `p ${rid()}` }), { apply: true, ...(await pctx()) });
    const postIds = await loadPostIds(admin);

    const ok = await migrateCommentOne(admin, mapCommentRow({
      id: crypto.randomUUID(), post_id: postLegacy, user_id: authorId, text: 'great', created_date: '2026-04-01T10:00:00.000Z',
    }), { apply: true, authIdIndex: await listAuthIdIndex(admin), postIds });
    expect(ok.action).toBe('created');
    const { data: c } = await admin.from('comments').select('*').eq('id', ok.rowId).single();
    expect(c.post_id).toBe(postLegacy.toLowerCase());
    expect(c.author_id).toBe(authorId);
    expect(c.body).toBe('great');
    expect(c).not.toHaveProperty('user_name');

    const skip = await migrateCommentOne(admin, mapCommentRow({ id: crypto.randomUUID(), post_id: crypto.randomUUID(), user_id: authorId, text: 'x' }),
      { apply: true, authIdIndex: await listAuthIdIndex(admin), postIds });
    expect(skip.action).toBe('skipped(post-unresolved)');
  });

  it('like: composite-PK idempotent; duplicate (post,user) → newest kept', async () => {
    const userId = await seedUser();
    const postAuthor = await seedUser();
    const postLegacy = crypto.randomUUID();
    await migratePostOne(admin, mapPostRow({ id: postLegacy, user_id: postAuthor, caption: `p ${rid()}` }), { apply: true, ...(await pctx()) });
    const postIds = await loadPostIds(admin);
    const authIdIndex = await listAuthIdIndex(admin);

    const older = { id: 'l1', user_id: userId, post_id: postLegacy, created_date: '2026-01-01T00:00:00.000Z' };
    const newer = { id: 'l2', user_id: userId, post_id: postLegacy, created_date: '2026-06-01T00:00:00.000Z' };
    const seenKeys = new Set();
    const plans = newestFirst([mapLikeRow(older), mapLikeRow(newer)]);
    const r1 = await migrateLikeOne(admin, plans[0], { apply: true, authIdIndex, postIds, seenKeys });
    const r2 = await migrateLikeOne(admin, plans[1], { apply: true, authIdIndex, postIds, seenKeys });
    expect(r1.action).toBe('created');
    expect(r2.action).toBe('skipped(duplicate-like)');
    const { data } = await admin.from('likes').select('*').eq('post_id', postLegacy.toLowerCase()).eq('user_id', userId);
    expect(data).toHaveLength(1);
    expect(new Date(data[0].created_at).getTime()).toBe(Date.parse('2026-06-01T00:00:00.000Z'));

    // re-run is unchanged
    const again = await migrateLikeOne(admin, mapLikeRow(newer), { apply: true, authIdIndex, postIds, seenKeys: new Set() });
    expect(again.action).toBe('unchanged');
  });

  it('reconcileContent: clean batch passes; injected drift reported, not fixed', async () => {
    const authorId = await seedUser();
    const commenterId = await seedUser();
    const postLegacy = crypto.randomUUID();
    const posts = [{ id: postLegacy, user_id: authorId, caption: `r ${rid()}`, status: 'active' }];
    const comments = [{ id: crypto.randomUUID(), post_id: postLegacy, user_id: commenterId, text: 'c' }];
    const likes = [{ id: 'lk', user_id: commenterId, post_id: postLegacy }];

    await migratePostOne(admin, mapPostRow(posts[0]), { apply: true, ...(await pctx()) });
    const postIds = await loadPostIds(admin);
    const authIdIndex = await listAuthIdIndex(admin);
    await migrateCommentOne(admin, mapCommentRow(comments[0]), { apply: true, authIdIndex, postIds });
    await migrateLikeOne(admin, mapLikeRow(likes[0]), { apply: true, authIdIndex, postIds, seenKeys: new Set() });

    const clean = await reconcileContent(admin, { posts, comments, likes });
    expect(clean.posts.pass).toBe(true);
    expect(clean.comments.pass).toBe(true);
    expect(clean.likes.pass).toBe(true);

    await admin.from('posts').update({ caption: 'TAMPERED' }).eq('id', postLegacy.toLowerCase());
    const drifted = await reconcileContent(admin, { posts, comments, likes });
    expect(drifted.posts.pass).toBe(false);
    expect(drifted.posts.discrepancies.fieldMismatches.some((m) => m.field === 'caption')).toBe(true);
    const { data: still } = await admin.from('posts').select('caption').eq('id', postLegacy.toLowerCase()).single();
    expect(still.caption).toBe('TAMPERED'); // read-only
  });
});
