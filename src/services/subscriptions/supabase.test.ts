import { describe, it, expect, afterEach } from 'vitest';

import * as subscriptions from './supabase';
import * as venues from '../venues/supabase';
import * as supaAuth from '../auth/supabase';
import { SUB_CREATE_FIELDS, SUB_UPDATE_FIELDS, PLAN_WRITE_FIELDS } from './types';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('subscriptions provider — contract, security, no direct-import leak', () => {
  it('exposes exactly the Step 3 contract, matching the base44 module', async () => {
    expect(Object.keys(subscriptions).sort()).toEqual(
      ['createBusinessSubscription', 'listBusinessSubscriptions', 'listSubscriptionPlans',
        'updateBusinessSubscription', 'updateSubscriptionPlan'].sort(),
    );
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const b = readFileSync(join(process.cwd(), 'src/services/subscriptions/base44.ts'), 'utf8');
    for (const fn of Object.keys(subscriptions)) {
      expect(b, `base44.ts must also export ${fn}`).toMatch(new RegExp(`\\b${fn}\\b`));
    }
  });

  it('the subscriptions service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/subscriptions', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('writes go directly through RLS — no Edge Function, and never a client business id', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/subscriptions/supabase.ts'), 'utf8');
    expect(src).not.toMatch(/functions\s*\.invoke/);
    expect(src).toMatch(/from\('business_subscriptions'\)\.insert/);
    // the client-writable whitelists must never carry the resolved / derived fields
    for (const forbidden of ['business_user_id', 'business_id', 'plan_code', 'plan_name', 'venue_id']) {
      expect(SUB_CREATE_FIELDS as readonly string[]).not.toContain(forbidden);
      expect(SUB_UPDATE_FIELDS as readonly string[]).not.toContain(forbidden);
    }
    expect(PLAN_WRITE_FIELDS as readonly string[]).not.toContain('code'); // code is the natural key
  });

  it('no component / page imports the subscriptions Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/subscriptions/supabase`).not.toMatch(/services\/subscriptions\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_subscriptions;
    delete process.env.VITE_BACKEND_subscriptions;
    expect(backendFor('subscriptions')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_subscriptions = saved;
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

function svc() {
  const { createClient } = require('@supabase/supabase-js');
  return createClient(SB_URL, SVC as string, { auth: { persistSession: false } });
}
async function freshUser() {
  const email = `sb_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}
async function ownerWithBusiness() {
  const me = await freshUser();
  await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
  return me;
}
async function planIdByCode(code: string): Promise<string> {
  const { data } = await svc().from('subscription_plans').select('id').eq('code', code).single();
  return data.id as string;
}
async function grantAdmin(userId: string) {
  const { error } = await svc().from('user_roles').insert({ user_id: userId, role: 'admin' });
  if (error) throw error;
}

describe.skipIf(!canRun || !SVC)('subscriptions provider against local Supabase', () => {
  it('listSubscriptionPlans: public read, sorted by sort_order', async () => {
    await freshUser();
    const plans = await subscriptions.listSubscriptionPlans({ sort: 'sort_order', limit: 50 });
    expect(plans.length).toBeGreaterThanOrEqual(2);
    expect(plans.map((p) => p.code)).toEqual(expect.arrayContaining(['free', 'pro']));
    expect(plans[0]).not.toHaveProperty('updated_at');
  });

  it('create: business owner subscribes; business_user_id is ignored; plan_code/plan_name come from the embed', async () => {
    const me = await ownerWithBusiness();
    const proId = await planIdByCode('pro');
    const sub = await subscriptions.createBusinessSubscription({
      business_user_id: '00000000-0000-0000-0000-0000000000ff', // ignored
      plan_id: proId, plan_code: 'IGNORED', plan_name: 'IGNORED',
      status: 'active', // forced to 'requested'
      requested_at: new Date().toISOString(),
    } as Record<string, unknown>);

    expect(sub.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(sub.status).toBe('requested');
    expect(sub.plan_id).toBe(proId);
    expect(sub.plan_code).toBe('pro');   // derived from subscription_plans(code)
    expect(sub.plan_name).toBe('Pro');   // derived from subscription_plans(name)
    expect(sub).not.toHaveProperty('business_id');

    // the row is attached to the caller's business, not the spoofed id
    const { data: mem } = await svc().from('business_members').select('business_id').eq('user_id', me.id).eq('role', 'business_owner').single();
    const { data: row } = await svc().from('business_subscriptions').select('business_id, status').eq('id', sub.id).single();
    expect(row.business_id).toBe(mem.business_id);
    expect(row.status).toBe('requested');
  });

  it('create: rejected for a user with no business', async () => {
    await freshUser();
    await expect(subscriptions.createBusinessSubscription({ plan_id: await planIdByCode('free') }))
      .rejects.toThrow(/no business/i);
  });

  it('list: business_user_id resolves to the caller’s business; a stranger sees none', async () => {
    const me = await ownerWithBusiness();
    await subscriptions.createBusinessSubscription({ plan_id: await planIdByCode('free') });
    const mine = await subscriptions.listBusinessSubscriptions({ where: { business_user_id: me.id }, sort: '-created_date', limit: 5 });
    expect(mine).toHaveLength(1);
    expect(mine[0].plan_code).toBe('free');
    expect(mine[0].plan_name).toBe('Free');

    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    const theirs = await subscriptions.listBusinessSubscriptions({ where: { business_user_id: me.id }, limit: 5 });
    expect(theirs).toHaveLength(0);
  });

  it('update: owner changes plan + status:requested (the UI patch); plan_code/plan_name in the patch are ignored', async () => {
    await ownerWithBusiness();
    const sub = await subscriptions.createBusinessSubscription({ plan_id: await planIdByCode('free') });
    const proId = await planIdByCode('pro');
    const up = await subscriptions.updateBusinessSubscription(sub.id, {
      plan_id: proId, plan_code: 'IGNORED', plan_name: 'IGNORED', status: 'requested',
      requested_at: new Date().toISOString(),
    } as Record<string, unknown>);
    expect(up.plan_id).toBe(proId);
    expect(up.plan_code).toBe('pro');
    expect(up.status).toBe('requested');
  });

  it('updateSubscriptionPlan: an admin can edit; a non-admin cannot', async () => {
    const me = await freshUser();
    const freeId = await planIdByCode('free');
    await expect(subscriptions.updateSubscriptionPlan(freeId, { price_zar: 1 }))
      .rejects.toThrow(/admin only/i);

    await grantAdmin(me.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(me.email, 'password123');
    const updated = await subscriptions.updateSubscriptionPlan(freeId, { description: `edited ${rid()}` });
    expect(updated.description).toMatch(/^edited /);
    // restore
    await svc().from('subscription_plans').update({ description: null }).eq('id', freeId);
  });
});
