import { describe, it, expect, afterEach } from 'vitest';

import * as bookings from './supabase';
import * as venues from '../venues/supabase';
import * as supaAuth from '../auth/supabase';
import { BOOKING_CREATE_FIELDS, BOOKING_UPDATE_FIELDS } from './types';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('bookings provider — contract, security, no direct-import leak', () => {
  it('exposes exactly the Step 3 contract, matching the base44 module', async () => {
    expect(Object.keys(bookings).sort()).toEqual(
      ['createBooking', 'listBookings', 'updateBooking'].sort(),
    );
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const b = readFileSync(join(process.cwd(), 'src/services/bookings/base44.ts'), 'utf8');
    for (const fn of Object.keys(bookings)) {
      expect(b, `base44.ts must also export ${fn}`).toMatch(new RegExp(`\\b${fn}\\b`));
    }
  });

  it('the bookings service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/bookings', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('writes go directly through RLS — no Edge Function, and never a client customer_id', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/bookings/supabase.ts'), 'utf8');
    expect(src).not.toMatch(/functions\s*\.invoke/);
    expect(src).toMatch(/from\('bookings'\)\.insert/);
    // the client-writable whitelists must not carry server-controlled / denormalised keys
    for (const forbidden of ['customer_id', 'venue_owner_id', 'venue_name', 'event_name']) {
      expect(BOOKING_CREATE_FIELDS as readonly string[]).not.toContain(forbidden);
      expect(BOOKING_UPDATE_FIELDS as readonly string[]).not.toContain(forbidden);
    }
    // venue_id may be set on create but never re-assigned on update
    expect(BOOKING_CREATE_FIELDS as readonly string[]).toContain('venue_id');
    expect(BOOKING_UPDATE_FIELDS as readonly string[]).not.toContain('venue_id');
    expect(BOOKING_UPDATE_FIELDS as readonly string[]).not.toContain('reference');
  });

  it('no component / page imports the bookings Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/bookings/supabase`).not.toMatch(/services\/bookings\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_bookings;
    delete process.env.VITE_BACKEND_bookings;
    expect(backendFor('bookings')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_bookings = saved;
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` (auto-skips)                      */
/* ========================================================================== */

const SB_URL = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${SB_URL}/rest/v1/`, { signal: AbortSignal.timeout(2500) })
  .then((r) => r.status === 200 || r.status === 401 || r.status === 404).catch(() => false);
const fnUp = await fetch(`${SB_URL}/functions/v1/createVenue`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = stackUp && fnUp;

const rid = () => Math.random().toString(36).slice(2, 10);

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
  __resetSupabaseClient();
});

async function freshUser() {
  const email = `bk_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}
/** a signed-in user who owns a fresh venue (via the createVenue Edge Function). */
async function ownerWithVenue() {
  const me = await freshUser();
  const v = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
  return { me, venue: v };
}

describe.skipIf(!canRun)('bookings provider against local Supabase', () => {
  it('create as the venue owner: renames date/time, drops denormalised fields, returns the Base44 shape', async () => {
    const { venue } = await ownerWithVenue();
    const ref = `VB-${rid().toUpperCase()}`;
    const b = await bookings.createBooking({
      venue_id: venue.id, venue_name: 'IGNORED', venue_owner_id: '00000000-0000-0000-0000-0000000000ff',
      customer_name: 'Alex', customer_phone: '082', date: '2026-10-01', time: '22:30',
      package_name: 'Booth', guests: 4, status: 'pending', reference: ref, notes: 'window',
    } as Record<string, unknown>);

    expect(b.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.date).toBe('2026-10-01');
    expect(b.time).toBe('22:30');
    expect(b.guests).toBe(4);
    expect(b.status).toBe('pending');
    expect(b.reference).toBe(ref);
    expect(b.venue_name).toMatch(/^V /); // from the venues(name) embed, not the payload
    expect(b).not.toHaveProperty('venue_owner_id');
    expect(b).not.toHaveProperty('booking_date');
    expect(b).not.toHaveProperty('customer_id'); // internal FK, never surfaced

    const svc = (() => {
      const { createClient } = require('@supabase/supabase-js');
      return createClient(SB_URL, SVC as string, { auth: { persistSession: false } });
    })();
    const { data: row } = await svc.from('bookings').select('booking_date, booking_time, customer_id').eq('id', b.id).single();
    expect(row.booking_date).toBe('2026-10-01');
    expect(String(row.booking_time)).toMatch(/^22:30/);
    expect(row.customer_id).toBe(null); // owner path — customer_id not set
  });

  it('list: scoped by RLS to the owner’s venue; a stranger sees none; sort maps -created_date', async () => {
    const { me, venue } = await ownerWithVenue();
    await bookings.createBooking({ venue_id: venue.id, customer_name: 'A', date: '2026-10-02', reference: `VB-${rid().toUpperCase()}` });
    await bookings.createBooking({ venue_id: venue.id, customer_name: 'B', date: '2026-10-03', reference: `VB-${rid().toUpperCase()}` });

    const mine = await bookings.listBookings({ where: { venue_id: venue.id }, sort: '-created_date', limit: 50 });
    expect(mine.length).toBe(2);
    expect(mine[0].venue_name).toMatch(/^V /);
    expect(new Date(mine[0].created_date as string).getTime())
      .toBeGreaterThanOrEqual(new Date(mine[1].created_date as string).getTime());

    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    const theirs = await bookings.listBookings({ where: { venue_id: venue.id }, limit: 50 });
    expect(theirs).toHaveLength(0);
    void me;
  });

  it('update: the venue owner can move a booking’s status; guests / status are coerced', async () => {
    const { venue } = await ownerWithVenue();
    const b = await bookings.createBooking({
      venue_id: venue.id, customer_name: 'A', date: '2026-10-04', guests: 0, status: 'nonsense',
      reference: `VB-${rid().toUpperCase()}`,
    } as Record<string, unknown>);
    expect(b.guests).toBe(1);       // 0 → 1
    expect(b.status).toBe('pending'); // invalid → pending

    const up = await bookings.updateBooking(b.id, { status: 'confirmed', time: '20:00' });
    expect(up.status).toBe('confirmed');
    expect(up.time).toBe('20:00');
  });

  it('create is rejected for a user who neither owns the venue nor books as themselves', async () => {
    const { venue } = await ownerWithVenue();
    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    await expect(bookings.createBooking({
      venue_id: venue.id, customer_name: 'X', date: '2026-10-05', reference: `VB-${rid().toUpperCase()}`,
    })).rejects.toThrow(/not permitted/i);
  });
});
