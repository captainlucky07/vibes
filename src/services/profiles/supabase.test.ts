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

import * as profiles from './supabase';
import * as supaAuth from '../auth/supabase';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('profiles provider — no server secret, no direct-import leak', () => {
  it('the profiles service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/profiles', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('no component / page imports the profiles Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue; // the seam itself may
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/profiles/supabase directly`)
        .not.toMatch(/services\/profiles\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js directly`)
        .not.toMatch(/@supabase\/supabase-js/);
    }
  });

  it('exposes exactly the Step 3 contract', () => {
    expect(Object.keys(profiles).sort()).toEqual(
      ['adminSetUserStatus', 'deactivateMyAccount', 'listUsers', 'updateMyProfile'].sort(),
    );
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` (auto-skips otherwise)            */
/* ========================================================================== */

const URL = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);

const rid = () => Math.random().toString(36).slice(2, 10);

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
});

async function newUser() {
  const email = `pv_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}

async function grantAdmin(userId: string) {
  const { createClient } = await import('@supabase/supabase-js');
  const svc = createClient(URL, SVC!, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await svc.from('user_roles').insert({ user_id: userId, role: 'admin' });
  if (error) throw error;
}

describe.skipIf(!stackUp)('profiles provider against local Supabase', () => {
  it('listUsers — a normal user sees only their own row (RLS)', async () => {
    const a = await newUser();
    const rows = await profiles.listUsers({ sort: '-created_date', limit: 200 });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(a.id);
    // shape the admin UI reads
    expect(rows[0]).toHaveProperty('display_name');
  });

  it.skipIf(!SVC)('updateMyProfile — self-edit succeeds via the Edge Function', async () => {
    const a = await newUser();
    const updated = await profiles.updateMyProfile({ display_name: 'New Name', city: 'Durban', avatar_url: 'https://cdn/a.png' });
    expect(updated.display_name).toBe('New Name');
    expect(updated.city).toBe('Durban');
    expect(updated.avatar_url).toBe('https://cdn/a.png'); // legacy URL round-trips

    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
    const { data } = await svc.from('profiles').select('display_name, city, avatar_path').eq('id', a.id).single();
    expect(data).toMatchObject({ display_name: 'New Name', city: 'Durban', avatar_path: 'https://cdn/a.png' });
  });

  it.skipIf(!SVC)('media: a stored avatar_path reads back as a public URL; a Supabase URL writes back as a path', async () => {
    const a = await newUser();
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });

    // migration-style stored path
    await svc.from('profiles').update({ avatar_path: `media/avatars/${a.id}/av.png` }).eq('id', a.id);
    const me = await profiles.listUsers({ limit: 1 });
    expect(me[0].avatar_url).toBe(`${URL}/storage/v1/object/public/media/avatars/${a.id}/av.png`);

    // write: the Edge Function reduces a Supabase public URL to the path
    await profiles.updateMyProfile({ avatar_url: `${URL}/storage/v1/object/public/uploads/${a.id}/new.png` });
    const { data } = await svc.from('profiles').select('avatar_path').eq('id', a.id).single();
    expect(data!.avatar_path).toBe(`uploads/${a.id}/new.png`);
  });

  it.skipIf(!SVC)('updateMyProfile — protected fields never reach the write path', async () => {
    const a = await newUser();
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
    await svc.from('profiles').update({ coin_balance: 25, is_verified: true, status: 'active' }).eq('id', a.id);

    // a patch of only protected/unknown fields is rejected before any network write
    await expect(profiles.updateMyProfile({ coin_balance: 999999, is_verified: false, role: 'admin', status: 'banned' }))
      .rejects.toThrow(/no permitted fields/i);
    await expect(profiles.updateMyProfile({ primary_role: 'wizard' })).rejects.toThrow(/no permitted fields/i);

    // a mixed patch applies only the allowed field
    await profiles.updateMyProfile({ bio: 'ok', coin_balance: 1, status: 'banned' });
    const { data } = await svc.from('profiles').select('bio, coin_balance, is_verified, status').eq('id', a.id).single();
    expect(data).toMatchObject({ bio: 'ok', coin_balance: 25, is_verified: true, status: 'active' });
  });

  it.skipIf(!SVC)('deactivateMyAccount — succeeds via the Edge Function, only the caller', async () => {
    const a = await newUser();
    const updated = await profiles.deactivateMyAccount('leaving');
    expect(updated.status).toBe('deactivated');
    expect(updated.deactivation_reason).toBe('leaving');

    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
    const { data } = await svc.from('profiles').select('status').eq('id', a.id).single();
    expect(data?.status).toBe('deactivated');
  });

  it('updateMyProfile / deactivateMyAccount — reject when there is no session', async () => {
    await supaAuth.signOut();
    __resetSupabaseClient();
    await expect(profiles.updateMyProfile({ display_name: 'x' })).rejects.toThrow(/unauthorized/i);
    await expect(profiles.deactivateMyAccount('x')).rejects.toThrow(/unauthorized/i);
  });

  it('adminSetUserStatus — a normal user cannot suspend anyone', async () => {
    const a = await newUser();
    await supaAuth.signOut();
    const b = await newUser();
    await expect(profiles.adminSetUserStatus(a.id, 'suspended')).rejects.toThrow(/not permitted|admin only/i);
    // and it did not take effect
    if (SVC) {
      const { createClient } = await import('@supabase/supabase-js');
      const svc = createClient(URL, SVC, { auth: { persistSession: false } });
      const { data } = await svc.from('profiles').select('status').eq('id', a.id).single();
      expect(data?.status).toBe('active');
    }
    void b;
  });

  it.skipIf(!SVC)('admin path — listUsers sees everyone with role, adminSetUserStatus works, self-suspend guarded', async () => {
    const admin = await newUser();
    const victim = await newUser();      // signs in as victim
    await supaAuth.signOut();

    await grantAdmin(admin.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(admin.email, 'password123');

    const rows = await profiles.listUsers({ sort: '-created_date', limit: 500 });
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const self = rows.find((r) => r.id === admin.id);
    expect(self?.role).toBe('admin');

    const updated = await profiles.adminSetUserStatus(victim.id, 'suspended');
    expect(updated.status).toBe('suspended');

    await expect(profiles.adminSetUserStatus(admin.id, 'suspended'))
      .rejects.toThrow(/cannot suspend your own account/i);

    // an admin editing their OWN descriptive fields via updateMyProfile DOES work
    const mine = await profiles.updateMyProfile({ city: 'Gqeberha' });
    expect(mine.city).toBe('Gqeberha');
  });
});
