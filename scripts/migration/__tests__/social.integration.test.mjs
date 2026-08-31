import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapVenueRow, migrateVenueOne } from '../lib/venues.mjs';
import { mapEventRow, migrateEventOne, loadVenueIds } from '../lib/events.mjs';
import { mapArtistRow, migrateArtistOne, loadEventIds, loadArtistIds } from '../lib/artists.mjs';
import { mapFollowRow, migrateFollowOne, newestFirst as followsNewest } from '../lib/follows.mjs';
import { mapReviewRow, migrateReviewOne, newestFirst as reviewsNewest } from '../lib/reviews.mjs';
import { reconcileSocial } from '../lib/reconcile-social.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);
const START = '2026-09-01T20:00:00.000Z';

describe.skipIf(!canRun)('Phase 1 Step 10 — social migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  async function seedUser() {
    const usrc = { id: crypto.randomUUID(), email: `so_${rid()}@vibes.test`, display_name: 'Social U' };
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
  async function seedArtist(userId) {
    const legacy = crypto.randomUUID();
    await migrateArtistOne(admin, mapArtistRow({ id: legacy, user_id: userId, stage_name: `DJ ${rid()}` }),
      { apply: true, authIdIndex: await listAuthIdIndex(admin), seenUsers: new Set() });
    return legacy.toLowerCase();
  }
  async function seedEvent(venueId) {
    const er = await migrateEventOne(admin, mapEventRow({ id: crypto.randomUUID(), title: `Ev ${rid()}`, venue_id: venueId, start_time: START }), {
      apply: true, venueIds: await loadVenueIds(admin), authIdIndex: await listAuthIdIndex(admin),
    });
    return er.eventId;
  }
  const ctx = async () => ({
    authIdIndex: await listAuthIdIndex(admin),
    venueIds: await loadVenueIds(admin),
    eventIds: await loadEventIds(admin),
    artistIds: await loadArtistIds(admin),
  });

  it('follow: creates, preserves uuid + created_at, sets the typed column, is idempotent', async () => {
    const followerId = await seedUser();
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);
    const CREATED = '2026-02-10T08:00:00.000Z';
    const src = { id: crypto.randomUUID(), follower_id: followerId, target_type: 'venue', target_id: venueId, created_date: CREATED };

    const r = await migrateFollowOne(admin, mapFollowRow(src), { apply: true, ...(await ctx()), seenKeys: new Set() });
    expect(r.action).toBe('created');
    expect(r.rowId).toBe(src.id.toLowerCase());

    const { data: f } = await admin.from('follows').select('*').eq('id', r.rowId).single();
    expect(f.follower_id).toBe(followerId);
    expect(f.target_type).toBe('venue');
    expect(f.venue_id).toBe(venueId);
    expect(f.artist_id).toBe(null);
    expect(f.target_id).toBe(venueId); // generated
    expect(new Date(f.created_at).getTime()).toBe(Date.parse(CREATED));

    const again = await migrateFollowOne(admin, mapFollowRow(src), { apply: true, ...(await ctx()), seenKeys: new Set() });
    expect(again.action).toBe('unchanged');
  });

  it('follow: artist target resolves via the Step-9 artist set', async () => {
    const followerId = await seedUser();
    const artistUserId = await seedUser();
    const artistId = await seedArtist(artistUserId);
    const r = await migrateFollowOne(admin, mapFollowRow({
      id: crypto.randomUUID(), follower_id: followerId, target_type: 'artist', target_id: artistId,
    }), { apply: true, ...(await ctx()), seenKeys: new Set() });
    expect(r.action).toBe('created');
    const { data: f } = await admin.from('follows').select('artist_id, target_id').eq('id', r.rowId).single();
    expect(f.artist_id).toBe(artistId);
    expect(f.target_id).toBe(artistId);
  });

  it('follow: unresolved follower / target → skipped, nothing written; duplicates → newest kept', async () => {
    const followerId = await seedUser();
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);

    const orphanFollower = await migrateFollowOne(admin, mapFollowRow({
      id: crypto.randomUUID(), follower_id: crypto.randomUUID(), target_type: 'venue', target_id: venueId,
    }), { apply: true, ...(await ctx()), seenKeys: new Set() });
    expect(orphanFollower.action).toBe('skipped(follower-unresolved)');

    const orphanTarget = await migrateFollowOne(admin, mapFollowRow({
      id: crypto.randomUUID(), follower_id: followerId, target_type: 'venue', target_id: crypto.randomUUID(),
    }), { apply: true, ...(await ctx()), seenKeys: new Set() });
    expect(orphanTarget.action).toBe('skipped(target-unresolved)');

    const older = { id: crypto.randomUUID(), follower_id: followerId, target_type: 'venue', target_id: venueId, created_date: '2026-01-01T00:00:00.000Z' };
    const newer = { id: crypto.randomUUID(), follower_id: followerId, target_type: 'venue', target_id: venueId, created_date: '2026-06-01T00:00:00.000Z' };
    const c = await ctx();
    const seenKeys = new Set();
    const plans = followsNewest([mapFollowRow(older), mapFollowRow(newer)]);
    const r1 = await migrateFollowOne(admin, plans[0], { apply: true, ...c, seenKeys });
    const r2 = await migrateFollowOne(admin, plans[1], { apply: true, ...c, seenKeys });
    expect(r1.action).toBe('created');
    expect(r1.rowId).toBe(newer.id.toLowerCase());
    expect(r2.action).toBe('skipped(duplicate-follow)');
  });

  it('review: creates, maps text->body, preserves uuid + created_at; idempotent + drift-detecting', async () => {
    const authorId = await seedUser();
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);
    const CREATED = '2026-02-15T12:00:00.000Z';
    const src = { id: crypto.randomUUID(), user_id: authorId, user_name: 'Kea', venue_id: venueId, rating: 4, text: 'solid', status: 'active', created_date: CREATED };
    const opts = { apply: true, authIdIndex: await listAuthIdIndex(admin), venueIds: await loadVenueIds(admin), seenKeys: new Set() };

    const r = await migrateReviewOne(admin, mapReviewRow(src), opts);
    expect(r.action).toBe('created');
    const { data: rv } = await admin.from('reviews').select('*').eq('id', r.rowId).single();
    expect(rv.author_id).toBe(authorId);
    expect(rv.venue_id).toBe(venueId);
    expect(rv.body).toBe('solid');
    expect(rv.rating).toBe(4);
    expect(new Date(rv.created_at).getTime()).toBe(Date.parse(CREATED));
    expect(rv).not.toHaveProperty('user_name');

    await admin.from('reviews').update({ body: 'STALE', rating: 1 }).eq('id', r.rowId);
    const dry = await migrateReviewOne(admin, mapReviewRow(src), { ...opts, apply: false, seenKeys: new Set() });
    expect(dry.action).toBe('would-update');
    expect(dry.changed).toEqual(expect.arrayContaining(['body', 'rating']));
    const u = await migrateReviewOne(admin, mapReviewRow(src), { ...opts, seenKeys: new Set() });
    expect(u.action).toBe('updated');
    const u2 = await migrateReviewOne(admin, mapReviewRow(src), { ...opts, seenKeys: new Set() });
    expect(u2.action).toBe('unchanged');
  });

  it('review: unresolved author/venue → skipped; duplicate (venue, author) → newest kept', async () => {
    const authorId = await seedUser();
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);
    const opts = { apply: true, authIdIndex: await listAuthIdIndex(admin), venueIds: await loadVenueIds(admin) };

    const orphan = await migrateReviewOne(admin, mapReviewRow({ id: crypto.randomUUID(), user_id: crypto.randomUUID(), venue_id: venueId, rating: 3 }), { ...opts, seenKeys: new Set() });
    expect(orphan.action).toBe('skipped(author-unresolved)');

    const older = { id: crypto.randomUUID(), user_id: authorId, venue_id: venueId, rating: 2, text: 'old', created_date: '2026-01-01T00:00:00.000Z' };
    const newer = { id: crypto.randomUUID(), user_id: authorId, venue_id: venueId, rating: 5, text: 'new', created_date: '2026-06-01T00:00:00.000Z' };
    const seenKeys = new Set();
    const plans = reviewsNewest([mapReviewRow(older), mapReviewRow(newer)]);
    const r1 = await migrateReviewOne(admin, plans[0], { ...opts, seenKeys });
    const r2 = await migrateReviewOne(admin, plans[1], { ...opts, seenKeys });
    expect(r1.action).toBe('created');
    expect(r1.rowId).toBe(newer.id.toLowerCase());
    expect(r2.action).toBe('skipped(duplicate-review)');
  });

  it('reconcileSocial: clean batch passes; injected drift is reported, not fixed', async () => {
    const followerId = await seedUser();
    const authorId = await seedUser();
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);

    const follows = [{ id: crypto.randomUUID(), follower_id: followerId, target_type: 'venue', target_id: venueId }];
    const reviews = [{ id: crypto.randomUUID(), user_id: authorId, venue_id: venueId, rating: 4, text: 'r' }];
    const c = await ctx();
    await migrateFollowOne(admin, mapFollowRow(follows[0]), { apply: true, ...c, seenKeys: new Set() });
    await migrateReviewOne(admin, mapReviewRow(reviews[0]), { apply: true, authIdIndex: c.authIdIndex, venueIds: c.venueIds, seenKeys: new Set() });

    const clean = await reconcileSocial(admin, { follows, reviews });
    expect(clean.follows.pass).toBe(true);
    expect(clean.reviews.pass).toBe(true);

    await admin.from('reviews').update({ body: 'TAMPERED', rating: 1 }).eq('id', reviews[0].id.toLowerCase());
    const drifted = await reconcileSocial(admin, { follows, reviews });
    expect(drifted.reviews.pass).toBe(false);
    expect(drifted.reviews.discrepancies.fieldMismatches.some((m) => m.field === 'body')).toBe(true);
    const { data: still } = await admin.from('reviews').select('body').eq('id', reviews[0].id.toLowerCase()).single();
    expect(still.body).toBe('TAMPERED'); // read-only
  });
});
