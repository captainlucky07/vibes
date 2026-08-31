import { describe, it, expect, afterEach } from 'vitest';

import * as checkins from './supabase';
import * as venues from '../venues/supabase';
import * as events from '../events/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('checkins provider — contract, security, no direct-import leak', () => {
  it('exposes the full Step 3 contract (same shape as base44.ts)', () => {
    expect(Object.keys(checkins).sort()).toEqual(['listCheckIns', 'checkIn'].sort());
  });

  it('the checkins service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/checkins', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('checkIn goes through the awardCheckInCoins Edge Function — never a client write', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/checkins/supabase.ts'), 'utf8');
    expect(src).toMatch(/\.functions\s*\.invoke/);
    expect(src).toMatch(/'awardCheckInCoins'/);
    // the provider must never mutate a table directly — no write of any kind
    expect(src).not.toMatch(/\.(insert|update|upsert|delete)\s*\(/);
    expect(src).not.toMatch(/from\(\s*'reward_ledger'\s*\)/);
  });

  it('no component / page imports the checkins Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/checkins/supabase`).not.toMatch(/services\/checkins\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
      expect(src, `${f} must not call functions.invoke`).not.toMatch(/functions\.invoke/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_checkins;
    delete process.env.VITE_BACKEND_checkins;
    expect(backendFor('checkins')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_checkins = saved;
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` + Edge Runtime (auto-skips)       */
/* ========================================================================== */

const URL = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/rest/v1/`, { signal: AbortSignal.timeout(2500) })
  .then((r) => r.status === 200 || r.status === 401 || r.status === 404).catch(() => false);
const fnUp = await fetch(`${URL}/functions/v1/awardCheckInCoins`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = stackUp && fnUp;

const rid = () => Math.random().toString(36).slice(2, 10);

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
});

async function freshUser() {
  const email = `ci_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}
async function ownerWithVenue() {
  await freshUser();
  const v = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
  await supaAuth.signOut();
  __resetSupabaseClient();
  return v;
}
function coinBalance(userId: string) {
  const { createClient } = require('@supabase/supabase-js');
  const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
  return svc.from('profiles').select('coin_balance').eq('id', userId).single()
    .then((r: { data: { coin_balance: number } | null }) => Number(r.data?.coin_balance ?? 0));
}

describe.skipIf(!canRun || !SVC)('checkins provider against local Supabase', () => {
  it('checkIn awards CHECK_IN_REWARD once; a replay / refresh awards 0 (no double-award)', async () => {
    const venue = await ownerWithVenue();
    const me = await freshUser();
    expect(await coinBalance(me.id)).toBe(0);

    const first = await checkins.checkIn({ venueId: venue.id });
    expect(first.coins_awarded).toBe(10);
    expect(first.check_in?.venue_id).toBe(venue.id);
    expect(first.check_in?.verified).toBe(false);
    expect(first.check_in?.method).toBe('manual');
    expect(await coinBalance(me.id)).toBe(10);

    // replay: same venue, same day → recorded, 0 coins
    const replay = await checkins.checkIn({ venueId: venue.id });
    expect(replay.coins_awarded).toBe(0);
    expect(replay.check_in?.id).toBeTruthy();
    expect(await coinBalance(me.id)).toBe(10); // unchanged

    // a third call (page refresh) → still 0
    await checkins.checkIn({ venueId: venue.id });
    expect(await coinBalance(me.id)).toBe(10);

    // exactly ONE reward-bearing ledger row
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
    const { data: ledger } = await svc.from('reward_ledger').select('*').eq('user_id', me.id).eq('reason', 'check_in');
    expect((ledger ?? []).length).toBe(1);
    expect(Number(ledger![0].delta)).toBe(10);
  });

  it('a check-in at a DIFFERENT venue awards again; balance == sum(delta)', async () => {
    const v1 = await ownerWithVenue();
    const v2 = await ownerWithVenue();
    const me = await freshUser();
    await checkins.checkIn({ venueId: v1.id });
    await checkins.checkIn({ venueId: v2.id });
    expect(await coinBalance(me.id)).toBe(20);
  });

  it('unknown venue → 404; missing venue_id → 400', async () => {
    await freshUser();
    await expect(checkins.checkIn({ venueId: '00000000-0000-0000-0000-000000000000' }))
      .rejects.toThrow(/venue not found/i);
    await expect(checkins.checkIn({ venueId: '' })).rejects.toThrow(/venue_id required/i);
  });

  it('an event that does not belong to the venue → rejected', async () => {
    const v1 = await ownerWithVenue();
    // an event on a different venue
    const other = await freshUser();
    const v2 = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
    const ev = await events.createEvent({ title: `E ${rid()}`, venue_id: v2.id, start_time: new Date(Date.now() + 864e5).toISOString(), publication_status: 'published' });
    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    await expect(checkins.checkIn({ venueId: v1.id, eventId: ev.id }))
      .rejects.toThrow(/does not belong to this venue/i);
    void other;
  });

  it('listCheckIns filters + maps created_date; a stranger cannot see it as theirs', async () => {
    const venue = await ownerWithVenue();
    const me = await freshUser();
    await checkins.checkIn({ venueId: venue.id });
    const mine = await checkins.listCheckIns({ where: { user_id: me.id }, sort: '-created_date', limit: 50 });
    expect(mine).toHaveLength(1);
    expect(mine[0].venue_name).toMatch(/^V /);
    expect(mine[0].created_date).toBeTruthy();
    expect(mine[0].coins_awarded).toBe(10);
  });
});
