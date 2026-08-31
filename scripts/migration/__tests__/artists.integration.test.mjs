import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapVenueRow, migrateVenueOne } from '../lib/venues.mjs';
import { mapEventRow, migrateEventOne, loadVenueIds } from '../lib/events.mjs';
import {
  mapArtistRow, mapPromoterRow, mapStaffRow, mapEventArtistRow,
  migrateArtistOne, migratePromoterOne, migrateStaffOne, migrateEventArtistOne,
  loadArtistIds, loadEventIds,
} from '../lib/artists.mjs';
import { reconcileArtists } from '../lib/reconcile-artists.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);
const START = '2026-09-01T20:00:00.000Z';

describe.skipIf(!canRun)('Phase 1 Step 9 — artists migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  async function seedUser() {
    const usrc = { id: crypto.randomUUID(), email: `au_${rid()}@vibes.test`, display_name: 'Art User' };
    const { plan } = mapUser(usrc);
    await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    return plan.authId;
  }
  async function seedVenue(ownerId) {
    const vsrc = { id: crypto.randomUUID(), name: `Venue ${rid()}`, city: 'JHB', owner_id: ownerId };
    const vr = await migrateVenueOne(admin, mapVenueRow(vsrc), {
      apply: true, authIdIndex: await listAuthIdIndex(admin), businessByOwner: new Map(),
    });
    return vr.venueId;
  }
  async function seedEvent(venueId) {
    const esrc = { id: crypto.randomUUID(), title: `Ev ${rid()}`, venue_id: venueId, start_time: START };
    const er = await migrateEventOne(admin, mapEventRow(esrc), {
      apply: true, venueIds: await loadVenueIds(admin), authIdIndex: await listAuthIdIndex(admin),
    });
    return er.eventId;
  }
  const authIndex = () => listAuthIdIndex(admin);

  it('artist: creates, preserves the uuid + created_at, derives nothing it should not', async () => {
    const userId = await seedUser();
    const CREATED = '2026-02-01T08:00:00.000Z';
    const src = {
      id: crypto.randomUUID(), user_id: userId, stage_name: `Nova ${rid()}`,
      genres: ['Amapiano'], photo_url: 'https://cdn/p.png', verification_status: 'pending',
      verification_type: 'id', account_status: 'active', follower_count: 42,
      created_date: CREATED,
    };
    const r = await migrateArtistOne(admin, mapArtistRow(src), {
      apply: true, authIdIndex: await authIndex(), seenUsers: new Set(),
    });
    expect(r.action).toBe('created');
    expect(r.rowId).toBe(src.id.toLowerCase());

    const { data: a } = await admin.from('artists').select('*').eq('id', r.rowId).single();
    expect(a.user_id).toBe(userId);
    expect(a.stage_name).toBe(src.stage_name);
    expect(a.photo_path).toBe('https://cdn/p.png');
    expect(a.verification_status).toBe('pending');
    expect(a.follower_count).toBe(42);
    expect(new Date(a.created_at).getTime()).toBe(Date.parse(CREATED));
    // no `verified` / `verification_type` columns exist
    expect(a).not.toHaveProperty('verified');
    expect(a).not.toHaveProperty('verification_type');
  });

  it('artist: idempotent + drift-detecting; unresolved user is skipped, never fabricated', async () => {
    const userId = await seedUser();
    const src = { id: crypto.randomUUID(), user_id: userId, stage_name: `Idem ${rid()}`, bio: 'v1' };
    await migrateArtistOne(admin, mapArtistRow(src), { apply: true, authIdIndex: await authIndex(), seenUsers: new Set() });

    await admin.from('artists').update({ bio: 'STALE' }).eq('id', src.id.toLowerCase());
    const dry = await migrateArtistOne(admin, mapArtistRow(src), { apply: false, authIdIndex: await authIndex(), seenUsers: new Set() });
    expect(dry.action).toBe('would-update');
    expect(dry.changed).toContain('bio');

    const a1 = await migrateArtistOne(admin, mapArtistRow(src), { apply: true, authIdIndex: await authIndex(), seenUsers: new Set() });
    expect(a1.action).toBe('updated');
    const a2 = await migrateArtistOne(admin, mapArtistRow(src), { apply: true, authIdIndex: await authIndex(), seenUsers: new Set() });
    expect(a2.action).toBe('unchanged');

    const orphan = await migrateArtistOne(admin, mapArtistRow({
      id: crypto.randomUUID(), user_id: crypto.randomUUID(), stage_name: 'Orphan',
    }), { apply: true, authIdIndex: await authIndex(), seenUsers: new Set() });
    expect(orphan.action).toBe('skipped(user-unresolved)');
    const { data } = await admin.from('artists').select('id').eq('stage_name', 'Orphan');
    expect(data ?? []).toHaveLength(0);
  });

  it('artist: two rows for the same user → newest kept, the other skipped (unique user_id)', async () => {
    const userId = await seedUser();
    const older = { id: crypto.randomUUID(), user_id: userId, stage_name: 'Older', created_date: '2026-01-01T00:00:00.000Z' };
    const newer = { id: crypto.randomUUID(), user_id: userId, stage_name: 'Newer', created_date: '2026-06-01T00:00:00.000Z' };
    const seenUsers = new Set();
    // migrate newest-first (as the CLI does)
    const r1 = await migrateArtistOne(admin, mapArtistRow(newer), { apply: true, authIdIndex: await authIndex(), seenUsers });
    const r2 = await migrateArtistOne(admin, mapArtistRow(older), { apply: true, authIdIndex: await authIndex(), seenUsers });
    expect(r1.action).toBe('created');
    expect(r2.action).toBe('skipped(duplicate-user)');
    const { data } = await admin.from('artists').select('stage_name').eq('user_id', userId);
    expect(data.map((x) => x.stage_name)).toEqual(['Newer']);
  });

  it('promoter: creates; the Step-9 migration still does not populate photo_path', async () => {
    // `promoter_profiles.photo_path` exists as of migration 0018 (Step 13), but
    // the Step-9 promoter migration tooling does not write it — it still emits
    // the "photo_url dropped" note and leaves the column null.
    const userId = await seedUser();
    const src = { id: crypto.randomUUID(), user_id: userId, organization_name: `Neon ${rid()}`, photo_url: 'https://cdn/x' };
    const r = await migratePromoterOne(admin, mapPromoterRow(src), { apply: true, authIdIndex: await authIndex(), seenUsers: new Set() });
    expect(r.action).toBe('created');
    expect(r.notes.join(' ')).toMatch(/photo_url dropped/);
    const { data: p } = await admin.from('promoter_profiles').select('*').eq('id', r.rowId).single();
    expect(p.photo_path ?? null).toBeNull();
  });

  it('staff: resolves venue_id; an unresolved venue → null + association downgraded', async () => {
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);
    const staffId = await seedUser();

    const ok = await migrateStaffOne(admin, mapStaffRow({
      id: crypto.randomUUID(), user_id: staffId, full_name: `Sipho ${rid()}`,
      venue_id: venueId, association_status: 'approved',
    }), { apply: true, authIdIndex: await authIndex(), venueIds: await loadVenueIds(admin), seenUsers: new Set() });
    expect(ok.action).toBe('created');
    const { data: s1 } = await admin.from('staff_profiles').select('venue_id, association_status').eq('id', ok.rowId).single();
    expect(s1.venue_id).toBe(venueId);
    expect(s1.association_status).toBe('approved');

    const staff2 = await seedUser();
    const bad = await migrateStaffOne(admin, mapStaffRow({
      id: crypto.randomUUID(), user_id: staff2, full_name: 'NoVenue',
      venue_id: crypto.randomUUID(), association_status: 'approved',
    }), { apply: true, authIdIndex: await authIndex(), venueIds: await loadVenueIds(admin), seenUsers: new Set() });
    expect(bad.action).toBe('created');
    expect(bad.notes.join(' ')).toMatch(/not migrated — venue_id null/);
    const { data: s2 } = await admin.from('staff_profiles').select('venue_id, association_status').eq('id', bad.rowId).single();
    expect(s2.venue_id).toBe(null);
    expect(s2.association_status).toBe('none');
  });

  it('event_artist: links a migrated event to a migrated artist; unresolved artist → skipped', async () => {
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);
    const eventId = await seedEvent(venueId);
    const artistUserId = await seedUser();
    const artistLegacy = crypto.randomUUID();
    await migrateArtistOne(admin, mapArtistRow({ id: artistLegacy, user_id: artistUserId, stage_name: `L ${rid()}` }),
      { apply: true, authIdIndex: await authIndex(), seenUsers: new Set() });

    const ctx = async () => ({
      apply: true, eventIds: await loadEventIds(admin), artistIds: await loadArtistIds(admin),
      authIdIndex: await authIndex(), seenPairs: new Set(),
    });

    const ok = await migrateEventArtistOne(admin, mapEventArtistRow({
      id: crypto.randomUUID(), event_id: eventId, artist_id: artistLegacy,
      status: 'confirmed', role: 'performer', requested_by: ownerId,
      requested_at: '2026-05-01T10:00:00.000Z',
    }), await ctx());
    expect(ok.action).toBe('created');
    const { data: ea } = await admin.from('event_artists').select('*').eq('id', ok.rowId).single();
    expect(ea.event_id).toBe(eventId);
    expect(ea.artist_id).toBe(artistLegacy.toLowerCase());
    expect(ea.status).toBe('confirmed');
    expect(ea.billing).toBe('support'); // role='performer' → default
    expect(ea.requested_by).toBe(ownerId);
    expect(new Date(ea.requested_at).getTime()).toBe(Date.parse('2026-05-01T10:00:00.000Z'));

    const skip = await migrateEventArtistOne(admin, mapEventArtistRow({
      id: crypto.randomUUID(), event_id: eventId, artist_id: crypto.randomUUID(),
    }), await ctx());
    expect(skip.action).toBe('skipped(artist-unresolved)');
  });

  it('reconcileArtists: a clean batch passes; injected drift is reported, not fixed', async () => {
    const userId = await seedUser();
    const artistLegacy = crypto.randomUUID();
    const artists = [{ id: artistLegacy, user_id: userId, stage_name: `R ${rid()}`, city: 'CPT' }];
    await migrateArtistOne(admin, mapArtistRow(artists[0]),
      { apply: true, authIdIndex: await authIndex(), seenUsers: new Set() });

    const clean = await reconcileArtists(admin, { artists });
    expect(clean.artists.pass).toBe(true);

    await admin.from('artists').update({ city: 'TAMPERED' }).eq('id', artistLegacy.toLowerCase());
    const drifted = await reconcileArtists(admin, { artists });
    expect(drifted.artists.pass).toBe(false);
    expect(drifted.artists.discrepancies.fieldMismatches.some((m) => m.field === 'city')).toBe(true);
    const { data: still } = await admin.from('artists').select('city').eq('id', artistLegacy.toLowerCase()).single();
    expect(still.city).toBe('TAMPERED'); // read-only
  });
});
