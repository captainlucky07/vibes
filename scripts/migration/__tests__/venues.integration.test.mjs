import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapVenueRow, migrateVenueOne } from '../lib/venues.mjs';
import { reconcileVenues } from '../lib/reconcile-venues.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;

const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 9);

describe.skipIf(!canRun)('Phase 1 Step 7 — venues migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  /** Step 5: create the owner's auth.users row. Returns its uuid. */
  async function seedOwner() {
    const src = { id: crypto.randomUUID(), email: `vo_${rid()}@vibes.test`, display_name: 'Venue Owner' };
    const { plan } = mapUser(src);
    await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    return plan.authId;
  }
  const run = async (opts) => {
    const businessByOwner = new Map();
    const authIdIndex = await listAuthIdIndex(admin);
    return { businessByOwner, authIdIndex, ...opts };
  };

  it('creates business + owner membership + venue, preserving the venue uuid', async () => {
    const ownerId = await seedOwner();
    const src = {
      id: crypto.randomUUID(), name: `Club ${rid()}`, type: 'club', city: 'Cape Town',
      owner_id: ownerId, lat: -33.92, lng: 18.42, music_genres: ['House'],
      logo_url: 'https://cdn/l.png', verified: true, featured: true, vibe_score: 12,
    };
    const plan = mapVenueRow(src);
    const ctx = await run({ apply: true });
    const r = await migrateVenueOne(admin, plan, ctx);

    expect(r.action).toBe('created');
    expect(r.venueId).toBe(src.id.toLowerCase());
    expect(r.ownerAuthId).toBe(ownerId);

    const { data: venue } = await admin.from('venues').select('*').eq('id', r.venueId).single();
    expect(venue.name).toBe(src.name);
    expect(venue.city).toBe('Cape Town');
    expect(venue.logo_path).toBe('https://cdn/l.png');
    expect(venue.verified).toBe(true);          // migration is authoritative (service role)
    expect(venue.featured).toBe(true);
    expect(Number(venue.vibe_score)).toBe(12);

    // business + membership
    const { data: biz } = await admin.from('businesses').select('*').eq('id', venue.business_id).single();
    expect(biz.legal_name).toBe(src.name);
    const { data: mem } = await admin.from('business_members').select('*')
      .eq('business_id', venue.business_id).eq('user_id', ownerId).single();
    expect(mem.role).toBe('business_owner');
  });

  it('is idempotent and detects drift', async () => {
    const ownerId = await seedOwner();
    const src = { id: crypto.randomUUID(), name: `Bar ${rid()}`, type: 'bar', city: 'Durban', owner_id: ownerId, description: 'good' };
    const plan = mapVenueRow(src);

    await migrateVenueOne(admin, plan, await run({ apply: true }));
    // tamper
    await admin.from('venues').update({ city: 'STALE', description: 'old' }).eq('id', src.id.toLowerCase());

    const dry = await migrateVenueOne(admin, plan, await run({ apply: false }));
    expect(dry.action).toBe('would-update');
    expect(dry.changed).toEqual(expect.arrayContaining(['city', 'description']));

    const r1 = await migrateVenueOne(admin, plan, await run({ apply: true }));
    expect(r1.action).toBe('updated');
    const { data: after1 } = await admin.from('venues').select('city').eq('id', src.id.toLowerCase()).single();
    expect(after1.city).toBe('Durban');

    const r2 = await migrateVenueOne(admin, plan, await run({ apply: true }));
    expect(r2.action).toBe('unchanged');
    expect(r2.changed).toEqual([]);
  });

  it('reuses one business for a second venue by the same owner', async () => {
    const ownerId = await seedOwner();
    const mk = (n) => mapVenueRow({ id: crypto.randomUUID(), name: `V${n}_${rid()}`, city: 'JHB', owner_id: ownerId });
    const ctx = await run({ apply: true });
    const a = await migrateVenueOne(admin, mk(1), ctx);
    const b = await migrateVenueOne(admin, mk(2), ctx);
    expect(a.businessId).toBe(b.businessId);
    const { count } = await admin.from('businesses').select('*', { count: 'exact', head: true });
    void count;
  });

  it('skips a venue whose owner Step 5 has not migrated — creates nothing', async () => {
    const src = mapVenueRow({ id: crypto.randomUUID(), name: `Orphan ${rid()}`, city: 'PE', owner_id: crypto.randomUUID() });
    const r = await migrateVenueOne(admin, src, await run({ apply: true }));
    expect(r.action).toBe('skipped(owner-unresolved)');
    const { data } = await admin.from('venues').select('id').eq('id', src.venueId);
    expect(data ?? []).toHaveLength(0);
  });

  it('dry-run writes nothing', async () => {
    const ownerId = await seedOwner();
    const src = mapVenueRow({ id: crypto.randomUUID(), name: `Dry ${rid()}`, city: 'JHB', owner_id: ownerId });
    const r = await migrateVenueOne(admin, src, await run({ apply: false }));
    expect(r.action).toBe('would-create');
    const { data } = await admin.from('venues').select('id').eq('id', src.venueId);
    expect(data ?? []).toHaveLength(0);
  });

  it('reconcileVenues: clean batch passes; injected drift is reported, not fixed', async () => {
    const ownerId = await seedOwner();
    const batch = [
      { id: crypto.randomUUID(), name: `R1_${rid()}`, type: 'club', city: 'JHB', owner_id: ownerId, verified: true },
      { id: crypto.randomUUID(), name: `R2_${rid()}`, type: 'lounge', city: 'CPT', owner_id: ownerId },
    ];
    const ctx = await run({ apply: true });
    for (const s of batch) await migrateVenueOne(admin, mapVenueRow(s), ctx);

    const clean = await reconcileVenues(admin, batch);
    expect(clean.pass).toBe(true);
    expect(clean.discrepancies.mismatchedNames).toHaveLength(0);
    expect(clean.discrepancies.ownershipMismatches).toHaveLength(0);

    await admin.from('venues').update({ name: 'TAMPERED' }).eq('id', batch[0].id.toLowerCase());
    const drifted = await reconcileVenues(admin, batch);
    expect(drifted.pass).toBe(false);
    expect(drifted.discrepancies.mismatchedNames[0]).toMatchObject({ base44: batch[0].name, supabase: 'TAMPERED' });
    const { data: still } = await admin.from('venues').select('name').eq('id', batch[0].id.toLowerCase()).single();
    expect(still.name).toBe('TAMPERED'); // read-only
  });
});
