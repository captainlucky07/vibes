import { describe, it, expect, afterEach } from 'vitest';

import * as promotions from './supabase';
import * as venues from '../venues/supabase';
import * as events from '../events/supabase';
import * as supaAuth from '../auth/supabase';
import { CAMPAIGN_WRITE_FIELDS, PRODUCT_WRITE_FIELDS } from './types';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('promotions provider — contract, security, no direct-import leak', () => {
  it('exposes exactly the Step 3 contract, matching the base44 module', async () => {
    expect(Object.keys(promotions).sort()).toEqual([
      'createCampaign', 'createPromotionProduct', 'listCampaigns', 'listPromotionProducts',
      'listPromotions', 'updateCampaign', 'updatePromotionProduct',
    ].sort());
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const b = readFileSync(join(process.cwd(), 'src/services/promotions/base44.ts'), 'utf8');
    for (const fn of Object.keys(promotions)) {
      expect(b, `base44.ts must also export ${fn}`).toMatch(new RegExp(`\\b${fn}\\b`));
    }
  });

  it('the promotions service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/promotions', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('writes go directly through RLS — no Edge Function, and never a client business id', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/promotions/supabase.ts'), 'utf8');
    expect(src).not.toMatch(/functions\s*\.invoke/);
    expect(src).toMatch(/from\('campaigns'\)\.insert/);
    for (const forbidden of ['business_user_id', 'business_id', 'venue_name', 'event_name', 'product_name', 'post_id', 'music_preferences']) {
      expect(CAMPAIGN_WRITE_FIELDS as readonly string[]).not.toContain(forbidden);
    }
    expect(PRODUCT_WRITE_FIELDS as readonly string[]).not.toContain('code'); // natural key
  });

  it('no component / page imports the promotions Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/promotions/supabase`).not.toMatch(/services\/promotions\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_promotions;
    delete process.env.VITE_BACKEND_promotions;
    expect(backendFor('promotions')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_promotions = saved;
  });

  it('listPromotions is a documented deferred stub returning []', async () => {
    await expect(promotions.listPromotions({ where: { venue_id: 'x', status: 'active' } })).resolves.toEqual([]);
    await expect(promotions.listPromotions()).resolves.toEqual([]);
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
  const email = `pm_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}
async function ownerWithVenue() {
  const me = await freshUser();
  const v = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
  return { me, venue: v };
}
async function grantAdmin(userId: string) {
  const { error } = await svc().from('user_roles').insert({ user_id: userId, role: 'admin' });
  if (error) throw error;
}

describe.skipIf(!canRun || !SVC)('promotions provider against local Supabase', () => {
  it('listPromotionProducts: public read, sorted by sort_order', async () => {
    await freshUser();
    const products = await promotions.listPromotionProducts({ where: { status: 'active' }, sort: 'sort_order', limit: 50 });
    expect(products.length).toBeGreaterThanOrEqual(1);
    expect(products.map((p) => p.code)).toContain('boost_event');
    expect(products[0]).not.toHaveProperty('updated_at');
  });

  it('createCampaign: member subscribes; business_user_id ignored; budget↔budget_zar; product_code↔product_id; names from embeds; post_id/music_preferences ignored; status clamped', async () => {
    const { me, venue } = await ownerWithVenue();
    const c = await promotions.createCampaign({
      business_user_id: '00000000-0000-0000-0000-0000000000ff', // ignored
      venue_id: venue.id, venue_name: 'IGNORED', event_name: 'IGNORED', product_name: 'IGNORED',
      post_id: 'IGNORED', music_preferences: ['house'],
      campaign_type: 'boost_event', objective: 'views', budget: 750,
      product_code: 'boost_event',
      status: 'active', // must clamp to draft/pending_payment — 'active' is not allowed on create → 'draft'
    } as Record<string, unknown>);

    expect(c.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(c.budget).toBe(750);              // budget_zar → budget
    expect(c.status).toBe('draft');          // 'active' clamped
    expect(c.venue_name).toMatch(/^V /);     // from venues(name) embed
    expect(c.product_code).toBe('boost_event'); // from promotion_products(code) embed
    expect(c.product_name).toBe('Boost Event');  // from promotion_products(name) embed
    expect(c).not.toHaveProperty('business_id');
    expect(c).not.toHaveProperty('post_id');
    expect(c).not.toHaveProperty('music_preferences');
    expect(c).not.toHaveProperty('budget_zar');

    const { data: mem } = await svc().from('business_members').select('business_id').eq('user_id', me.id).eq('role', 'business_owner').single();
    const { data: row } = await svc().from('campaigns').select('business_id, budget_zar, product_id').eq('id', c.id).single();
    expect(row.business_id).toBe(mem.business_id);         // caller's business, not the spoofed id
    expect(Number(row.budget_zar)).toBe(750);
    expect(row.product_id).toBeTruthy();
  });

  it('createCampaign explicitly allows pending_payment (the BizPromotions flow)', async () => {
    await ownerWithVenue();
    const c = await promotions.createCampaign({
      campaign_type: 'featured_venue', objective: 'profile_visits', budget: 500, status: 'pending_payment',
    });
    expect(c.status).toBe('pending_payment');
  });

  it('createCampaign: rejected for a user with no business', async () => {
    await freshUser();
    await expect(promotions.createCampaign({ campaign_type: 'boost_event' })).rejects.toThrow(/no business/i);
  });

  it('listCampaigns: business_user_id resolves to the caller’s business; a stranger sees none', async () => {
    const { me } = await ownerWithVenue();
    await promotions.createCampaign({ campaign_type: 'boost_event', budget: 100 });
    const mine = await promotions.listCampaigns({ where: { business_user_id: me.id }, sort: '-created_date', limit: 50 });
    expect(mine).toHaveLength(1);
    expect(mine[0].campaign_type).toBe('boost_event');

    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    const theirs = await promotions.listCampaigns({ where: { business_user_id: me.id }, limit: 50 });
    expect(theirs).toHaveLength(0);
  });

  it('updateCampaign: a member cannot move a campaign to active; an admin can', async () => {
    const { me } = await ownerWithVenue();
    const c = await promotions.createCampaign({ campaign_type: 'boost_event', status: 'pending_payment' });

    // a member trying to self-activate a pending_payment row → RLS USING hides it
    await expect(promotions.updateCampaign(c.id, { status: 'active' })).rejects.toThrow(/not permitted/i);

    // a member editing a DRAFT row but pushing status:'active' → the RLS CHECK trips
    const draft = await promotions.createCampaign({ campaign_type: 'featured_venue', status: 'draft' });
    await expect(promotions.updateCampaign(draft.id, { status: 'active' })).rejects.toThrow(/not permitted/i);
    // …but the member CAN still edit a draft field
    const edited = await promotions.updateCampaign(draft.id, { target_audience: 'students' });
    expect(edited.target_audience).toBe('students');
    expect(edited.status).toBe('draft');

    await grantAdmin(me.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(me.email, 'password123');
    const approved = await promotions.updateCampaign(c.id, { status: 'active', admin_feedback: 'ok' });
    expect(approved.status).toBe('active');
    expect(approved.admin_feedback).toBe('ok');
  });

  it('updatePromotionProduct: an admin can edit; a non-admin cannot', async () => {
    const me = await freshUser();
    const { data: prod } = await svc().from('promotion_products').select('id').eq('code', 'boost_event').single();
    await expect(promotions.updatePromotionProduct(prod.id, { price_zar: 1 })).rejects.toThrow(/admin only/i);

    await grantAdmin(me.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(me.email, 'password123');
    const updated = await promotions.updatePromotionProduct(prod.id, { limits: `edited ${rid()}` });
    expect(updated.limits).toMatch(/^edited /);
    await svc().from('promotion_products').update({ limits: null }).eq('id', prod.id);
  });
});
