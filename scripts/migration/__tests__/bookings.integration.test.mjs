import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapVenueRow, migrateVenueOne } from '../lib/venues.mjs';
import { loadVenueIds } from '../lib/events.mjs';
import { loadEventIds, loadStaffProfileIds } from '../lib/artists.mjs';
import { mapBookingRow, migrateBookingOne } from '../lib/bookings.mjs';
import { reconcileBookings } from '../lib/reconcile-bookings.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);

describe.skipIf(!canRun)('Phase 1 Step 16 — bookings migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  async function seedUser() {
    const src = { id: crypto.randomUUID(), email: `bk_${rid()}@vibes.test`, display_name: 'Bk' };
    const { plan } = mapUser(src);
    await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    return plan.authId;
  }
  async function seedVenue(ownerId) {
    const vr = await migrateVenueOne(admin, mapVenueRow({ id: crypto.randomUUID(), name: `V ${rid()}`, city: 'JHB', owner_id: ownerId }), {
      apply: true, authIdIndex: await listAuthIdIndex(admin), businessByOwner: new Map(),
    });
    return vr.venueId;
  }
  const ctx = async () => ({
    apply: true,
    venueIds: await loadVenueIds(admin),
    eventIds: await loadEventIds(admin),
    staffIds: await loadStaffProfileIds(admin),
    authIdIndex: await listAuthIdIndex(admin),
  });

  it('creates the booking (uuid preserved), renames date/time, sets customer_id from the creator; idempotent + drift', async () => {
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);
    const bookingId = crypto.randomUUID();
    const src = {
      id: bookingId, venue_id: venueId, venue_name: 'DROP', venue_owner_id: ownerId, created_by_id: ownerId,
      customer_name: `Cust ${rid()}`, customer_phone: '083', date: '2026-10-01', time: '21:00:00',
      package_name: 'Booth', guests: 6, status: 'confirmed', reference: `VB-${rid().toUpperCase()}`,
      notes: 'near the DJ', created_date: '2026-08-05T12:00:00.000Z',
    };
    const r = await migrateBookingOne(admin, mapBookingRow(src), await ctx());
    expect(r.action).toBe('created');
    expect(r.rowId).toBe(bookingId);

    const { data: row } = await admin.from('bookings').select('*').eq('id', bookingId).single();
    expect(row.venue_id).toBe(venueId);
    expect(row.booking_date).toBe('2026-10-01');
    expect(String(row.booking_time)).toMatch(/^21:00/);
    expect(row.guests).toBe(6);
    expect(row.status).toBe('confirmed');
    expect(row.customer_id).toBe(ownerId); // creator → customer_id
    expect(new Date(row.created_at).getTime()).toBe(Date.parse('2026-08-05T12:00:00.000Z'));

    const again = await migrateBookingOne(admin, mapBookingRow(src), await ctx());
    expect(again.action).toBe('unchanged');

    await admin.from('bookings').update({ notes: 'STALE' }).eq('id', bookingId);
    const drift = await migrateBookingOne(admin, mapBookingRow(src), await ctx());
    expect(drift.action).toBe('updated');
    const { data: fixed } = await admin.from('bookings').select('notes').eq('id', bookingId).single();
    expect(fixed.notes).toBe('near the DJ');
  });

  it('unresolved venue → skipped; unresolved event / staff / creator → null + note', async () => {
    const skip = await migrateBookingOne(
      admin, mapBookingRow({ id: crypto.randomUUID(), venue_id: crypto.randomUUID(), date: '2026-10-02' }), await ctx());
    expect(skip.action).toBe('skipped(venue-unresolved)');

    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);
    const r = await migrateBookingOne(admin, mapBookingRow({
      id: crypto.randomUUID(), venue_id: venueId, date: '2026-10-03',
      event_id: crypto.randomUUID(), preferred_staff_id: crypto.randomUUID(), created_by_id: crypto.randomUUID(),
      reference: `VB-${rid().toUpperCase()}`,
    }), await ctx());
    expect(r.action).toBe('created');
    expect(r.eventId).toBe(null);
    expect(r.staffId).toBe(null);
    expect(r.customerId).toBe(null);
    expect(r.notes.join(' ')).toMatch(/event .* null/);
    expect(r.notes.join(' ')).toMatch(/staff .* null/);
    expect(r.notes.join(' ')).toMatch(/creator .* null/);
  });

  it('a missing reference is generated; a colliding reference is regenerated', async () => {
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);
    const c = await ctx();

    const noRef = await migrateBookingOne(admin, mapBookingRow({
      id: crypto.randomUUID(), venue_id: venueId, date: '2026-10-04', customer_name: 'NoRef',
    }), c);
    expect(noRef.action).toBe('created');
    expect(noRef.reference).toMatch(/^VB-MIG-/);

    // two different bookings that both carry the same Base44 reference
    const shared = `VB-DUP-${rid().toUpperCase()}`;
    const a = await migrateBookingOne(admin, mapBookingRow({
      id: crypto.randomUUID(), venue_id: venueId, date: '2026-10-05', reference: shared,
    }), c);
    const b = await migrateBookingOne(admin, mapBookingRow({
      id: crypto.randomUUID(), venue_id: venueId, date: '2026-10-06', reference: shared,
    }), c);
    expect(a.action).toBe('created');
    expect(b.action).toBe('created');
    expect(b.reference).not.toBe(a.reference);
    expect(b.notes.join(' ')).toMatch(/collided — regenerated/);
  });

  it('dry-run writes nothing', async () => {
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);
    const bookingId = crypto.randomUUID();
    const c = { ...(await ctx()), apply: false };
    const r = await migrateBookingOne(admin, mapBookingRow({
      id: bookingId, venue_id: venueId, date: '2026-10-07', reference: `VB-${rid().toUpperCase()}`,
    }), c);
    expect(r.action).toBe('would-create');
    const { data } = await admin.from('bookings').select('id').eq('id', bookingId).maybeSingle();
    expect(data).toBe(null);
  });

  it('reconcileBookings: clean batch passes; injected drift is reported, not fixed', async () => {
    const ownerId = await seedUser();
    const venueId = await seedVenue(ownerId);
    const bookingId = crypto.randomUUID();
    const exportList = [{
      id: bookingId, venue_id: venueId, created_by_id: ownerId,
      customer_name: `Rec ${rid()}`, date: '2026-10-08', guests: 2, status: 'pending',
      reference: `VB-${rid().toUpperCase()}`, created_date: '2026-08-06T10:00:00.000Z',
    }];
    await migrateBookingOne(admin, mapBookingRow(exportList[0]), await ctx());

    const clean = await reconcileBookings(admin, exportList);
    expect(clean.pass).toBe(true);

    await admin.from('bookings').update({ status: 'confirmed' }).eq('id', bookingId);
    const drifted = await reconcileBookings(admin, exportList);
    expect(drifted.pass).toBe(false);
    expect(drifted.discrepancies.fieldMismatches.some((m) => m.legacyId === bookingId && m.field === 'status')).toBe(true);
    const { data: still } = await admin.from('bookings').select('status').eq('id', bookingId).single();
    expect(still.status).toBe('confirmed'); // read-only — not repaired
  });

  it('MIGRATION_TARGET gate: only local | staging', async () => {
    const { loadConfig } = await import('../lib/config.mjs');
    const saved = process.env.MIGRATION_TARGET;
    process.env.MIGRATION_TARGET = 'production';
    expect(() => loadConfig({ apply: true })).toThrow(/MIGRATION_TARGET/);
    process.env.MIGRATION_TARGET = 'staging';
    expect(() => loadConfig({ apply: true })).not.toThrow();
    if (saved === undefined) delete process.env.MIGRATION_TARGET; else process.env.MIGRATION_TARGET = saved;
  });
});
