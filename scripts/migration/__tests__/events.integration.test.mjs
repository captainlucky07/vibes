import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapVenueRow, migrateVenueOne } from '../lib/venues.mjs';
import { mapEventRow, migrateEventOne, loadVenueIds } from '../lib/events.mjs';
import { reconcileEvents } from '../lib/reconcile-events.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);
const START = '2026-09-01T20:00:00.000Z';

describe.skipIf(!canRun)('Phase 1 Step 8 — events migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  /** Step 5 + Step 7: seed an owner + a venue. Returns { ownerId, venueId }. */
  async function seedVenue() {
    const usrc = { id: crypto.randomUUID(), email: `eo_${rid()}@vibes.test`, display_name: 'Ev Owner' };
    const { plan } = mapUser(usrc);
    await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    const vsrc = { id: crypto.randomUUID(), name: `Venue ${rid()}`, city: 'JHB', owner_id: plan.authId };
    const vr = await migrateVenueOne(admin, mapVenueRow(vsrc), {
      apply: true, authIdIndex: await listAuthIdIndex(admin), businessByOwner: new Map(),
    });
    return { ownerId: plan.authId, venueId: vr.venueId };
  }
  const ctx = async (apply) => ({ apply, venueIds: await loadVenueIds(admin), authIdIndex: await listAuthIdIndex(admin) });

  it('creates the event, preserving the uuid, the exact instant and featured', async () => {
    const { venueId } = await seedVenue();
    const CREATED = '2026-04-15T08:00:00.000Z';
    const src = {
      id: crypto.randomUUID(), title: `Night ${rid()}`, venue_id: venueId,
      start_time: START, end_time: '2026-09-02T02:00:00.000Z', created_date: CREATED,
      music_genre: 'Amapiano', publication_status: 'published', featured: true,
      views: 25, has_tickets: true, price_from: 120, flyer_url: 'https://cdn/f.png',
    };
    const r = await migrateEventOne(admin, mapEventRow(src), await ctx(true));
    expect(r.action).toBe('created');
    expect(r.eventId).toBe(src.id.toLowerCase());

    const { data: e } = await admin.from('events').select('*').eq('id', r.eventId).single();
    expect(e.title).toBe(src.title);
    expect(e.kind).toBe('venue');
    expect(e.venue_id).toBe(venueId);
    expect(new Date(e.start_at).getTime()).toBe(Date.parse(START));   // instant preserved
    expect(new Date(e.end_at).getTime()).toBe(Date.parse('2026-09-02T02:00:00.000Z'));
    expect(new Date(e.created_at).getTime()).toBe(Date.parse(CREATED)); // original creation time preserved
    expect(e.publication_status).toBe('published');
    expect(e.featured).toBe(true);                                    // service-role migration is authoritative
    expect(Number(e.views)).toBe(25);
    expect(e.flyer_path).toBe('https://cdn/f.png');
  });

  it('resolves promoter_id, and is idempotent + drift-detecting', async () => {
    const { ownerId, venueId } = await seedVenue();
    const src = { id: crypto.randomUUID(), title: `P ${rid()}`, venue_id: venueId, promoter_id: ownerId, start_time: START, description: 'v1' };
    await migrateEventOne(admin, mapEventRow(src), await ctx(true));
    const { data: e0 } = await admin.from('events').select('promoter_id').eq('id', src.id.toLowerCase()).single();
    expect(e0.promoter_id).toBe(ownerId);

    await admin.from('events').update({ description: 'STALE', publication_status: 'draft' }).eq('id', src.id.toLowerCase());
    const dry = await migrateEventOne(admin, mapEventRow(src), await ctx(false));
    expect(dry.action).toBe('would-update');
    expect(dry.changed).toEqual(expect.arrayContaining(['description', 'publication_status']));

    const r1 = await migrateEventOne(admin, mapEventRow(src), await ctx(true));
    expect(r1.action).toBe('updated');
    const r2 = await migrateEventOne(admin, mapEventRow(src), await ctx(true));
    expect(r2.action).toBe('unchanged');
    expect(r2.changed).toEqual([]);
  });

  it('skips an event whose venue was not migrated — creates nothing', async () => {
    const src = mapEventRow({ id: crypto.randomUUID(), title: `Orphan ${rid()}`, venue_id: crypto.randomUUID(), start_time: START });
    const r = await migrateEventOne(admin, src, await ctx(true));
    expect(r.action).toBe('skipped(venue-unresolved)');
    const { data } = await admin.from('events').select('id').eq('id', src.eventId);
    expect(data ?? []).toHaveLength(0);
  });

  it('dry-run writes nothing', async () => {
    const { venueId } = await seedVenue();
    const src = mapEventRow({ id: crypto.randomUUID(), title: `Dry ${rid()}`, venue_id: venueId, start_time: START });
    const r = await migrateEventOne(admin, src, await ctx(false));
    expect(r.action).toBe('would-create');
    const { data } = await admin.from('events').select('id').eq('id', src.eventId);
    expect(data ?? []).toHaveLength(0);
  });

  it('reconcileEvents: clean batch passes; injected drift & time shift are reported, not fixed', async () => {
    const { venueId } = await seedVenue();
    const batch = [
      { id: crypto.randomUUID(), title: `R1 ${rid()}`, venue_id: venueId, start_time: START, publication_status: 'published' },
      { id: crypto.randomUUID(), title: `R2 ${rid()}`, venue_id: venueId, start_time: '2026-09-05T21:00:00.000Z', featured: true },
    ];
    const c = await ctx(true);
    for (const s of batch) await migrateEventOne(admin, mapEventRow(s), c);

    const clean = await reconcileEvents(admin, batch);
    expect(clean.pass).toBe(true);
    expect(clean.discrepancies.timeMismatches).toHaveLength(0);
    expect(clean.discrepancies.venueRelationshipMismatches).toHaveLength(0);

    await admin.from('events').update({ start_at: '2026-09-01T21:00:00.000Z', title: 'TAMPERED' }).eq('id', batch[0].id.toLowerCase());
    const drifted = await reconcileEvents(admin, batch);
    expect(drifted.pass).toBe(false);
    expect(drifted.discrepancies.mismatchedTitles.length).toBeGreaterThan(0);
    expect(drifted.discrepancies.timeMismatches.length).toBeGreaterThan(0);
    const { data: still } = await admin.from('events').select('title').eq('id', batch[0].id.toLowerCase()).single();
    expect(still.title).toBe('TAMPERED'); // read-only
  });
});
