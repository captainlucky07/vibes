import { describe, it, expect, afterEach } from 'vitest';

import * as rewards from './supabase';
import * as checkins from '../checkins/supabase';
import * as venues from '../venues/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('rewards provider — contract, security, no direct-import leak', () => {
  it('exposes the full Step 3 contract (read-only)', () => {
    expect(Object.keys(rewards).sort()).toEqual(['listRewardTransactions'].sort());
  });

  it('the rewards service source contains no service-role key / DB URL and no write path', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    const src = readFileSync(join(process.cwd(), 'src/services/rewards/supabase.ts'), 'utf8');
    expect(src).not.toMatch(SECRET);
    expect(src).not.toMatch(/\.insert\(|\.update\(|\.delete\(|\.upsert\(/); // read only
  });

  it('no component / page imports the rewards Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/rewards/supabase`).not.toMatch(/services\/rewards\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_rewards;
    delete process.env.VITE_BACKEND_rewards;
    expect(backendFor('rewards')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_rewards = saved;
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
  const email = `rw_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}

describe.skipIf(!canRun || !SVC)('rewards provider against local Supabase', () => {
  it('listRewardTransactions returns only the caller\'s rows, with a synthesised reason label', async () => {
    // owner + venue
    await freshUser();
    const venue = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
    await supaAuth.signOut();
    __resetSupabaseClient();

    const me = await freshUser();
    await checkins.checkIn({ venueId: venue.id });

    const list = await rewards.listRewardTransactions({ where: { user_id: me.id }, sort: '-created_date', limit: 50 });
    expect(list).toHaveLength(1);
    expect(list[0].delta).toBe(10);
    expect(list[0].reason).toBe('Check-in reward'); // enum → label
    expect(list[0].reason_code).toBe('check_in');
    expect(list[0].created_date).toBeTruthy();

    // a different user sees none of it (reward_ledger_select is own/admin)
    await supaAuth.signOut();
    __resetSupabaseClient();
    const other = await freshUser();
    const theirs = await rewards.listRewardTransactions({ where: { user_id: me.id }, limit: 50 });
    expect(theirs).toHaveLength(0);
    void other;
  });

  it('the opening-balance ledger row surfaces as "Opening balance"', async () => {
    const me = await freshUser();
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
    await svc.from('reward_ledger').insert({
      user_id: me.id, delta: 30, reason: 'adjustment', ref_type: 'migration:opening_balance', balance_after: 30,
    });
    await svc.from('profiles').update({ coin_balance: 30 }).eq('id', me.id);

    const list = await rewards.listRewardTransactions({ where: { user_id: me.id }, limit: 50 });
    expect(list[0].reason).toBe('Opening balance');
  });
});
