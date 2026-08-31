import { describe, it, expect, afterEach } from 'vitest';

// minimal window shim (the auth impl this test drives touches window.location)
const ORIGIN = 'http://localhost:5173';
let lastHref = '';
(globalThis as unknown as { window: unknown }).window = {
  location: {
    get origin() { return ORIGIN; },
    get href() { return lastHref; },
    set href(v: string) { lastHref = v; },
  },
};

import * as venues from './supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('venues provider — contract, no secret, no direct-import leak', () => {
  it('exposes exactly the Step 3 contract, matching the base44 module', async () => {
    expect(Object.keys(venues).sort()).toEqual(
      ['createVenue', 'getVenue', 'listVenues', 'updateVenue'].sort(),
    );
    // read the base44 module's exports without importing it (it loads window)
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const b = readFileSync(join(process.cwd(), 'src/services/venues/base44.ts'), 'utf8');
    for (const fn of Object.keys(venues)) {
      expect(b, `base44.ts must also export ${fn}`).toMatch(new RegExp(`\\b${fn}\\b`));
    }
  });

  it('the venues service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/venues', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('no component / page imports the venues Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/venues/supabase`).not.toMatch(/services\/venues\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
      expect(src, `${f} must not call functions.invoke`).not.toMatch(/functions\.invoke/);
    }
  });

  it('backend selector: base44 by default, supabase only when the flag is set', () => {
    const saved = process.env.VITE_BACKEND_venues;
    delete process.env.VITE_BACKEND_venues;
    // note: backendFor reads import.meta.env under vite; process.env fallback here
    expect(backendFor('venues')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_venues = saved;
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` (auto-skips otherwise)            */
/* ========================================================================== */

const URL = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/functions/v1/createVenue`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);

const rid = () => Math.random().toString(36).slice(2, 10);

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
});

async function newUserWithVenue(extra: Record<string, unknown> = {}) {
  const email = `vv_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  const venue = await venues.createVenue({ name: `Spot ${rid()}`, city: 'Cape Town', type: 'club', ...extra });
  return { email, id: me.id as string, venue };
}

async function grantAdmin(userId: string) {
  const { createClient } = await import('@supabase/supabase-js');
  const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
  const { error } = await svc.from('user_roles').insert({ user_id: userId, role: 'admin' });
  if (error) throw error;
}

describe.skipIf(!stackUp)('venues provider against local Supabase', () => {
  it('createVenue (Edge Function) bootstraps the venue; getVenue + public listVenues see it', async () => {
    const { venue } = await newUserWithVenue({ description: 'rooftop', music_genres: ['House'] });
    expect(venue.id).toBeTruthy();
    expect(venue.name).toMatch(/^Spot /);
    expect(venue.verified).toBe(false);      // protected default
    expect(venue.subscription_tier).toBe('free');

    const got = await venues.getVenue(venue.id);
    expect(got.name).toBe(venue.name);
    expect(got.description).toBe('rooftop');

    await supaAuth.signOut();
    __resetSupabaseClient();
    const all = await venues.listVenues({ sort: '-created_date', limit: 200 });
    expect(all.some((v) => v.id === venue.id)).toBe(true); // public read (anon)
  });

  it('listVenues({ where: { owner_id } }) returns only that owner\'s venues', async () => {
    const a = await newUserWithVenue();
    const mine = await venues.listVenues({ where: { owner_id: a.id }, sort: '-created_date', limit: 10 });
    expect(mine.map((v) => v.id)).toEqual([a.venue.id]);
    expect(mine[0].owner_id).toBe(a.id);
  });

  it('updateVenue — the owner can edit descriptive fields', async () => {
    const a = await newUserWithVenue();
    const updated = await venues.updateVenue(a.venue.id, {
      description: 'new copy', city: 'Durban', logo_url: 'https://cdn/l.png',
    });
    expect(updated.description).toBe('new copy');
    expect(updated.city).toBe('Durban');
    expect(updated.logo_url).toBe('https://cdn/l.png');
  });

  it('updateVenue — the owner cannot escalate verified / featured (guard_venues)', async () => {
    const a = await newUserWithVenue();
    await expect(venues.updateVenue(a.venue.id, { verified: true })).rejects.toThrow(/server-controlled/i);
    await expect(venues.updateVenue(a.venue.id, { featured: true })).rejects.toThrow(/server-controlled/i);
    await expect(venues.updateVenue(a.venue.id, { subscription_tier: 'premium' })).rejects.toThrow(/server-controlled/i);
  });

  it('updateVenue — a different user cannot modify someone else\'s venue (IDOR)', async () => {
    const victim = await newUserWithVenue();
    await supaAuth.signOut();
    const attacker = await newUserWithVenue();
    await expect(venues.updateVenue(victim.venue.id, { name: 'PWNED' })).rejects.toThrow(/not permitted/i);
    void attacker;
  });

  it.skipIf(!SVC)('updateVenue — an admin CAN set verified / featured', async () => {
    const a = await newUserWithVenue();
    await grantAdmin(a.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(a.email, 'password123');

    const v = await venues.updateVenue(a.venue.id, { verified: true, verification_type: 'official', featured: true });
    expect(v.verified).toBe(true);
    expect(v.featured).toBe(true);
  });

  it('createVenue — a client-supplied owner_id / verified / business_id is ignored', async () => {
    const a = await newUserWithVenue();
    await supaAuth.signOut();
    const b = await newUserWithVenue({
      owner_id: a.id, verified: true, featured: true, subscription_tier: 'premium',
      business_id: '00000000-0000-0000-0000-000000000000', vibe_score: 999,
    } as Record<string, unknown>);
    expect(b.venue.verified).toBe(false);
    expect(b.venue.subscription_tier).toBe('free');
    expect(Number(b.venue.vibe_score ?? 0)).toBe(0);
    // it belongs to B, not A
    const bMine = await venues.listVenues({ where: { owner_id: b.id }, limit: 10 });
    expect(bMine.some((v) => v.id === b.venue.id)).toBe(true);
  });

  it('createVenue — name and city are required', async () => {
    await supaAuth.register({ email: `vv_${rid()}@vibes.test`, password: 'password123' });
    await expect(venues.createVenue({ name: 'No City' })).rejects.toThrow(/required/i);
  });

  it('createVenue / updateVenue reject when there is no session', async () => {
    await supaAuth.signOut();
    __resetSupabaseClient();
    await expect(venues.createVenue({ name: 'X', city: 'Y' })).rejects.toThrow(/unauthorized/i);
  });

  it.skipIf(!SVC)('media: a stored Storage path reads back as a public URL; a Supabase URL writes back as a path', async () => {
    const a = await newUserWithVenue();
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });

    // migration-style: the column holds a bucket-prefixed Storage path
    const path = `media/venues/${a.venue.id}/logo-x.png`;
    await svc.from('venues').update({ logo_path: path, photos: [path] }).eq('id', a.venue.id);

    const got = await venues.getVenue(a.venue.id);
    expect(got.logo_url).toBe(`${URL}/storage/v1/object/public/${path}`);
    expect(got.photos?.[0]).toBe(`${URL}/storage/v1/object/public/${path}`);

    // write: a Supabase public URL coming back from an upload is reduced to the path
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(a.email, 'password123');
    const publicUrl = `${URL}/storage/v1/object/public/uploads/${a.id}/new.png`;
    await venues.updateVenue(a.venue.id, { logo_url: publicUrl });
    const { data: row } = await svc.from('venues').select('logo_path').eq('id', a.venue.id).single();
    expect(row!.logo_path).toBe(`uploads/${a.id}/new.png`);

    // a legacy Base44 CDN URL passes straight through on both read and write
    await venues.updateVenue(a.venue.id, { logo_url: 'https://media.base44.com/images/public/legacy.png' });
    const legacy = await venues.getVenue(a.venue.id);
    expect(legacy.logo_url).toBe('https://media.base44.com/images/public/legacy.png');
  });
});
