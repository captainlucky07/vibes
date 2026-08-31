import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapVenueRow, migrateVenueOne } from '../lib/venues.mjs';
import { mapEventRow, migrateEventOne, loadVenueIds } from '../lib/events.mjs';
import { loadEventIds } from '../lib/artists.mjs';
import { mapCheckInRow, migrateCheckInOne } from '../lib/checkins.mjs';
import { reconcileEngagement } from '../lib/reconcile-engagement.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);
const START = '2026-09-01T20:00:00.000Z';

describe.skipIf(!canRun)('Phase 1 Step 12 — engagement migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  async function seedUser(openingCoins = 0) {
    const usrc = { id: crypto.randomUUID(), email: `en_${rid()}@vibes.test`, display_name: 'Eng U', coin_balance: openingCoins };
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
  });

  it('check-in: creates, preserves uuid + created_at + coins_awarded (no ledger row); idempotent + drift', async () => {
    const userId = await seedUser();
    const venueId = await seedVenue(await seedUser());
    const CREATED = '2026-04-01T22:30:00.000Z';
    const src = {
      id: crypto.randomUUID(), user_id: userId, user_name: 'Kea', venue_id: venueId, venue_name: 'ignored-on-write? no, real col',
      verified: false, method: 'manual', coins_awarded: 10, created_date: CREATED,
    };
    const r = await migrateCheckInOne(admin, mapCheckInRow(src), { apply: true, ...(await ctx()) });
    expect(r.action).toBe('created');

    const { data: ci } = await admin.from('check_ins').select('*').eq('id', r.rowId).single();
    expect(ci.user_id).toBe(userId);
    expect(ci.venue_id).toBe(venueId);
    expect(ci.coins_awarded).toBe(10);
    expect(ci.checkin_local_day).toBeTruthy(); // trigger filled it
    expect(new Date(ci.created_at).getTime()).toBe(Date.parse(CREATED));

    // NO reward_ledger row was created by the check-in migration
    const { data: led } = await admin.from('reward_ledger').select('id').eq('user_id', userId).eq('reason', 'check_in');
    expect(led ?? []).toHaveLength(0);

    await admin.from('check_ins').update({ user_name: 'STALE', verified: true }).eq('id', r.rowId);
    const dry = await migrateCheckInOne(admin, mapCheckInRow(src), { apply: false, ...(await ctx()) });
    expect(dry.action).toBe('would-update');
    expect(dry.changed).toEqual(expect.arrayContaining(['user_name', 'verified']));
    const u = await migrateCheckInOne(admin, mapCheckInRow(src), { apply: true, ...(await ctx()) });
    expect(u.action).toBe('updated');
    const u2 = await migrateCheckInOne(admin, mapCheckInRow(src), { apply: true, ...(await ctx()) });
    expect(u2.action).toBe('unchanged');
  });

  it('check-in: unresolved venue → skipped (NOT NULL, restrict); unresolved event → event_id null', async () => {
    const userId = await seedUser();
    const skip = await migrateCheckInOne(admin, mapCheckInRow({ id: crypto.randomUUID(), user_id: userId, venue_id: crypto.randomUUID() }), { apply: true, ...(await ctx()) });
    expect(skip.action).toBe('skipped(venue-unresolved)');

    const venueId = await seedVenue(await seedUser());
    const noEvent = await migrateCheckInOne(admin, mapCheckInRow({ id: crypto.randomUUID(), user_id: userId, venue_id: venueId, event_id: crypto.randomUUID() }), { apply: true, ...(await ctx()) });
    expect(noEvent.action).toBe('created');
    expect(noEvent.notes.join(' ')).toMatch(/event .* not migrated — event_id null/);
    const { data } = await admin.from('check_ins').select('event_id').eq('id', noEvent.rowId).single();
    expect(data.event_id).toBe(null);
  });

  it('check-in: a second reward-bearing row for the same user+venue+day is re-inserted with coins_awarded=0', async () => {
    const userId = await seedUser();
    const venueId = await seedVenue(await seedUser());
    const day = '2026-04-10T20:00:00.000Z';
    const c = await ctx();
    const a = await migrateCheckInOne(admin, mapCheckInRow({ id: crypto.randomUUID(), user_id: userId, venue_id: venueId, coins_awarded: 10, created_date: day }), { apply: true, ...c });
    const b = await migrateCheckInOne(admin, mapCheckInRow({ id: crypto.randomUUID(), user_id: userId, venue_id: venueId, coins_awarded: 10, created_date: day }), { apply: true, ...c });
    expect(a.action).toBe('created');
    expect(a.coinsAwarded).toBe(10);
    expect(b.action).toBe('created');
    expect(b.coinsAwarded).toBe(0);
    expect(b.notes.join(' ')).toMatch(/daily-reward duplicate/);

    // re-running the same export must NOT try to bump the zeroed row back to 10
    // (that trips check_ins_one_reward_per_day on UPDATE) — it stays unchanged.
    const bSrc = mapCheckInRow({ id: b.rowId, user_id: userId, venue_id: venueId, coins_awarded: 10, created_date: day });
    const b2 = await migrateCheckInOne(admin, bSrc, { apply: true, ...c });
    expect(b2.action).toBe('unchanged');
    expect(b2.coinsAwarded).toBe(0);
    const { data: still } = await admin.from('check_ins').select('coins_awarded').eq('id', b.rowId).single();
    expect(still.coins_awarded).toBe(0);
  });

  it('reconcileEngagement: check-ins match; reward invariants pass; injected mirror mismatch is reported, not fixed', async () => {
    const userId = await seedUser(30); // opening balance 30 → one ledger row, coin_balance 30
    const venueId = await seedVenue(await seedUser());
    const checkIns = [{ id: crypto.randomUUID(), user_id: userId, venue_id: venueId, coins_awarded: 10, created_date: '2026-04-02T21:00:00.000Z' }];
    await migrateCheckInOne(admin, mapCheckInRow(checkIns[0]), { apply: true, ...(await ctx()) });

    // rewards export = a single opening-balance transaction summing to 30
    const rewards = [{ id: crypto.randomUUID(), user_id: userId, delta: 30, reason: 'opening', balance_after: 30 }];

    const clean = await reconcileEngagement(admin, { checkIns, rewards });
    expect(clean.checkIns.pass).toBe(true);
    expect(clean.rewards.pass).toBe(true);
    // reward invariants are scoped to the users this run touched, not the whole
    // ledger table — so a stale snapshot on an unrelated user can't fail it
    expect(clean.rewards.totals.usersWithLedger).toBe(1);

    // tamper with the mirror
    await admin.from('profiles').update({ coin_balance: 9999 }).eq('id', userId);
    const drifted = await reconcileEngagement(admin, { checkIns, rewards });
    expect(drifted.rewards.pass).toBe(false);
    expect(drifted.rewards.discrepancies.mirrorMismatches.some((m) => m.userId === userId)).toBe(true);
    const { data: still } = await admin.from('profiles').select('coin_balance').eq('id', userId).single();
    expect(Number(still.coin_balance)).toBe(9999); // read-only — not repaired
    await admin.from('profiles').update({ coin_balance: 30 }).eq('id', userId);
  });
});
