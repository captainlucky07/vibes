import { describe, it, expect, afterEach } from 'vitest';

// window shim for the auth impl this test drives
const ORIGIN = 'http://localhost:5173';
let lastHref = '';
(globalThis as unknown as { window: unknown }).window = {
  location: {
    get origin() { return ORIGIN; },
    get href() { return lastHref; },
    set href(v: string) { lastHref = v; },
  },
};

import * as businesses from './supabase';
import * as venues from '../venues/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('businesses provider — contract, security, no direct-import leak', () => {
  it('exposes exactly the Step 3 contract, matching the base44 module', async () => {
    expect(Object.keys(businesses).sort()).toEqual(
      ['createBusinessApplication', 'listBusinessApplications', 'updateBusinessApplication'].sort(),
    );
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const b = readFileSync(join(process.cwd(), 'src/services/businesses/base44.ts'), 'utf8');
    for (const fn of Object.keys(businesses)) {
      expect(b, `base44.ts must also export ${fn}`).toMatch(new RegExp(`\\b${fn}\\b`));
    }
  });

  it('the businesses service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/businesses', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('createBusinessApplication goes through the Edge Function — never a client businesses INSERT', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/businesses/supabase.ts'), 'utf8');
    expect(src).toMatch(/\.functions\s*\.invoke/);
    expect(src).toMatch(/'createBusinessApplication'/);
    expect(src).not.toMatch(/from\(\s*'businesses'\s*\)\.insert/);
  });

  it('no component / page imports the businesses Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/businesses/supabase`).not.toMatch(/services\/businesses\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_businesses;
    delete process.env.VITE_BACKEND_businesses;
    expect(backendFor('businesses')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_businesses = saved;
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` + Edge Runtime (auto-skips)       */
/* ========================================================================== */

const URL = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const fnUp = await fetch(`${URL}/functions/v1/createBusinessApplication`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = fnUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 10);

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
  __resetSupabaseClient();
});

async function freshUser() {
  const email = `bz_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}
function svc() {
  const { createClient } = require('@supabase/supabase-js');
  return createClient(URL, SVC as string, { auth: { persistSession: false } });
}
async function grantAdmin(userId: string) {
  const { error } = await svc().from('user_roles').insert({ user_id: userId, role: 'admin' });
  if (error) throw error;
}

describe.skipIf(!canRun)('businesses provider against local Supabase', () => {
  it('create bootstraps business + owner membership; maps fields; owner is the caller not the payload', async () => {
    const me = await freshUser();
    const app = await businesses.createBusinessApplication({
      owner_id: '00000000-0000-0000-0000-0000000000ff', // spoof — must be ignored
      owner_name: 'Fake', owner_email: 'fake@x.z',
      business_name: `Skyline ${rid()}`, business_type: 'brand', contact_email: 'c@sky.z',
      status: 'draft', liquor_license: true,
      address: 'DROP', website: 'DROP', social_links: { x: 1 }, representative_name: 'DROP',
      logo_url: 'https://media.base44.com/images/public/legacy-logo.png',
    } as Record<string, unknown>);

    expect(app.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(app.status).toBe('draft');
    expect(app.business_name).toMatch(/^Skyline /);
    expect(app.business_type).toBe('brand');
    expect(app.liquor_license).toBe(true);
    expect(app.owner_email).toBe('c@sky.z');                 // businesses.contact_email
    expect(app.logo_url).toBe('https://media.base44.com/images/public/legacy-logo.png'); // legacy URL untouched
    expect(app).not.toHaveProperty('reviewer_id');            // suppressed
    expect(app.address).toBeUndefined();                      // dropped

    const s = svc();
    const { data: mem } = await s.from('business_members').select('user_id, role').eq('user_id', me.id);
    expect(mem).toEqual([{ user_id: me.id, role: 'business_owner' }]);
    const { data: rows } = await s.from('business_applications').select('id, business_id').eq('id', app.id);
    expect(rows).toHaveLength(1);
  });

  it('a second create returns the existing open application (one per business)', async () => {
    await freshUser();
    const a = await businesses.createBusinessApplication({ business_name: `B ${rid()}`, business_type: 'club', status: 'draft' });
    const b = await businesses.createBusinessApplication({ business_name: `B ${rid()}`, status: 'draft' });
    expect(b.id).toBe(a.id);
    const { data } = await svc().from('business_applications').select('id').eq('business_id', (await svc().from('business_applications').select('business_id').eq('id', a.id).single()).data.business_id);
    expect(data).toHaveLength(1);
  });

  it('an existing createVenue-synthesised business is reused', async () => {
    const me = await freshUser();
    const venue = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
    const bizIdBefore = (await svc().from('business_members').select('business_id').eq('user_id', me.id).single()).data.business_id;

    const app = await businesses.createBusinessApplication({ business_name: `Real Name ${rid()}`, business_type: 'brand', status: 'draft' });
    const bizIdAfter = (await svc().from('business_applications').select('business_id').eq('id', app.id).single()).data.business_id;
    expect(bizIdAfter).toBe(bizIdBefore);                        // reused, not a new business
    // business_type was the bootstrap default 'club' -> overwritten with 'brand'
    const { data: biz } = await svc().from('businesses').select('business_type, legal_name').eq('id', bizIdAfter).single();
    expect(biz.business_type).toBe('brand');
    void venue;
  });

  it('list — a normal user sees only their own; sort maps -created_date -> created_at desc', async () => {
    const me = await freshUser();
    await businesses.createBusinessApplication({ business_name: `L ${rid()}`, status: 'draft' });
    const mine = await businesses.listBusinessApplications({ where: { owner_id: me.id }, sort: '-created_date', limit: 10 });
    expect(mine).toHaveLength(1);
    expect(mine[0].created_date).toBeTruthy();

    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    const theirs = await businesses.listBusinessApplications({ where: { owner_id: me.id }, limit: 10 });
    expect(theirs).toHaveLength(0); // RLS: not a member
  });

  it('update — draft business-field edit routes to businesses; city derives from the linked venue', async () => {
    const me = await freshUser();
    const app = await businesses.createBusinessApplication({ business_name: `U ${rid()}`, business_type: 'club', status: 'draft' });
    // draft edit: whole "form" of business fields
    const up = await businesses.updateBusinessApplication(app.id, {
      business_name: 'Renamed', description: 'rooftop bar', contact_phone: '082',
    });
    expect(up.business_name).toBe('Renamed');
    expect(up.city).toBeUndefined(); // no venue linked yet

    // link a venue → city surfaces
    const venue = await venues.createVenue({ name: `V ${rid()}`, city: 'Durban', type: 'club' });
    const linked = await businesses.updateBusinessApplication(app.id, { status: 'submitted', venue_id: venue.id });
    expect(linked.status).toBe('submitted');
    expect(linked.city).toBe('Durban');
    void me;
  });

  it.skipIf(!SVC)('update — an admin review maps reviewed_by:\'admin\' to the admin\'s uuid (suppressed on read)', async () => {
    // an owner + a draft app
    const owner = await freshUser();
    const app = await businesses.createBusinessApplication({ business_name: `R ${rid()}`, status: 'draft' });
    await businesses.updateBusinessApplication(app.id, { status: 'submitted' });
    await supaAuth.signOut();
    __resetSupabaseClient();

    const admin = await freshUser();
    await grantAdmin(admin.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(admin.email, 'password123');

    const reviewed = await businesses.updateBusinessApplication(app.id, {
      status: 'more_info', admin_feedback: 'need the license', reviewed_at: new Date().toISOString(), reviewed_by: 'admin',
    });
    expect(reviewed.status).toBe('more_info');
    expect(reviewed.admin_feedback).toBe('need the license');
    expect(reviewed).not.toHaveProperty('reviewer_id');

    const { data: row } = await svc().from('business_applications').select('reviewer_id').eq('id', app.id).single();
    expect(row.reviewer_id).toBe(admin.id); // the literal 'admin' string never persisted
    void owner;
  });

  it('a caller-supplied Base44 application UUID is preserved as the row id', async () => {
    await freshUser();
    const legacyId = '11111111-2222-4333-8444-555555555555';
    const app = await businesses.createBusinessApplication({
      id: legacyId, business_name: `Keep ${rid()}`, business_type: 'club', status: 'draft',
    } as Record<string, unknown>);
    expect(app.id).toBe(legacyId);
    const { data } = await svc().from('business_applications').select('id').eq('id', legacyId);
    expect(data).toHaveLength(1);
  });

  it('a bucket-relative logo_path resolves to a public storage URL on read', async () => {
    const me = await freshUser();
    const app = await businesses.createBusinessApplication({ business_name: `Logo ${rid()}`, status: 'draft' });
    const bizId = (await svc().from('business_applications').select('business_id').eq('id', app.id).single()).data.business_id;
    await svc().from('businesses').update({ logo_path: 'media/businesses/x/logo.png' }).eq('id', bizId);

    const [row] = await businesses.listBusinessApplications({ where: { owner_id: me.id }, limit: 1 });
    expect(row.logo_url).toMatch(/^https?:\/\//);
    expect(row.logo_url).toContain('/storage/v1/object/public/media/businesses/x/logo.png');
  });

  it('create rejects when there is no session', async () => {
    await supaAuth.signOut();
    __resetSupabaseClient();
    await expect(businesses.createBusinessApplication({ business_name: 'X' })).rejects.toThrow(/unauthorized/i);
  });
});
