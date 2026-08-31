import { describe, it, expect, afterEach } from 'vitest';

import * as artists from './supabase';
import * as venues from '../venues/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('artists provider — contract, security, no direct-import leak', () => {
  it('exposes the full Step 3 contract (same shape as base44.ts)', () => {
    expect(Object.keys(artists).sort()).toEqual([
      'listArtists', 'getArtist', 'createArtist', 'updateArtist',
      'listPromoterProfiles', 'createPromoterProfile', 'updatePromoterProfile',
      'listStaffProfiles', 'createStaffProfile', 'updateStaffProfile',
      'respondStaffAssociation',
    ].sort());
  });

  it('the artists service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/artists', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('respondStaffAssociation goes through the Edge Function (no direct approval write)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/artists/supabase.ts'), 'utf8');
    expect(src).toMatch(/functions\.invoke<[^>]*>\('respondStaffAssociation'/);
    // the provider must never write the server-controlled approval fields itself
    const { STAFF_WRITE_FIELDS } = await import('./types');
    expect(STAFF_WRITE_FIELDS).not.toContain('approved_by');
    expect(STAFF_WRITE_FIELDS).not.toContain('approved_at');
  });

  it('no component / page imports the artists Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/artists/supabase`).not.toMatch(/services\/artists\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
      expect(src, `${f} must not call functions.invoke`).not.toMatch(/functions\.invoke/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_artists;
    delete process.env.VITE_BACKEND_artists;
    expect(backendFor('artists')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_artists = saved;
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` (auto-skips otherwise)            */
/* ========================================================================== */

const URL = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/rest/v1/`, { signal: AbortSignal.timeout(2500) })
  .then((r) => r.status === 200 || r.status === 401 || r.status === 404).catch(() => false);
const fnUp = await fetch(`${URL}/functions/v1/respondStaffAssociation`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = stackUp && fnUp;

const rid = () => Math.random().toString(36).slice(2, 10);

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
});

async function freshUser(role = 'dj') {
  const email = `ar_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  void role;
  return { email, id: me.id as string };
}
async function grantAdmin(userId: string) {
  const { createClient } = await import('@supabase/supabase-js');
  const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
  const { error } = await svc.from('user_roles').insert({ user_id: userId, role: 'admin' });
  if (error) throw error;
}

describe.skipIf(!canRun)('artists provider — Artist against local Supabase', () => {
  it('createArtist stamps user_id from the session; getArtist maps photo_url + derives verified', async () => {
    await freshUser();
    const a = await artists.createArtist({
      stage_name: `Nova ${rid()}`, bio: 'bass', city: 'CPT', genres: ['Amapiano'],
      photo_url: 'https://cdn/p.png', user_id: '00000000-0000-0000-0000-000000000000', // ignored
      verified: true, verification_status: 'verified', // ignored / guard-checked
    } as Record<string, unknown>);
    expect(a.id).toBeTruthy();
    expect(a.photo_url).toBe('https://cdn/p.png');
    // a fresh artist can't self-verify: guard_pro_verification only allows none|rejected -> pending
    expect(a.verification_status).toBe('none');
    expect(a.verified).toBe(false);

    const got = await artists.getArtist(a.id);
    expect(got.stage_name).toBe(a.stage_name);
    expect(got.verified).toBe(false);
  });

  it('listArtists filters by user_id and sorts', async () => {
    const u = await freshUser();
    const a = await artists.createArtist({ stage_name: `S ${rid()}` });
    const mine = await artists.listArtists({ where: { user_id: u.id }, sort: '-created_date', limit: 10 });
    expect(mine.map((x) => x.id)).toEqual([a.id]);
  });

  it('updateArtist — owner edits; request verification none->pending; non-owner cannot (IDOR)', async () => {
    await freshUser();
    const a = await artists.createArtist({ stage_name: `V ${rid()}` });
    const up = await artists.updateArtist(a.id, { bio: 'new bio', city: 'JHB' });
    expect(up.bio).toBe('new bio');
    const req = await artists.updateArtist(a.id, { verification_status: 'pending' });
    expect(req.verification_status).toBe('pending');

    await supaAuth.signOut();
    await freshUser();
    await expect(artists.updateArtist(a.id, { bio: 'PWNED' })).rejects.toThrow(/not permitted/i);
  });

  it('updateArtist — a non-privileged writer cannot jump straight to verified', async () => {
    await freshUser();
    const a = await artists.createArtist({ stage_name: `G ${rid()}` });
    await expect(artists.updateArtist(a.id, { verification_status: 'verified' }))
      .rejects.toThrow(/transition not permitted/i);
  });

  it.skipIf(!SVC)('updateArtist — an admin CAN set verification_status directly', async () => {
    const u = await freshUser();
    const a = await artists.createArtist({ stage_name: `A ${rid()}` });
    await grantAdmin(u.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(u.email, 'password123');
    const up = await artists.updateArtist(a.id, { verification_status: 'verified' });
    expect(up.verification_status).toBe('verified');
    expect(up.verified).toBe(true);
  });
});

describe.skipIf(!canRun)('artists provider — PromoterProfile + StaffProfile', () => {
  it('promoter CRUD; photo_url now persists to promoter_profiles.photo_path (Step 13)', async () => {
    await freshUser();
    const p = await artists.createPromoterProfile({
      organization_name: `Neon ${rid()}`, city: 'JHB', contact_email: 'x@y.z',
      photo_url: 'https://media.base44.com/images/public/p.png', // column added in 0018
    } as Record<string, unknown>);
    expect(p.organization_name).toMatch(/^Neon /);
    expect(p.photo_url).toBe('https://media.base44.com/images/public/p.png'); // legacy URL round-trips
    const up = await artists.updatePromoterProfile(p.id, { bio: 'promotions' });
    expect(up.bio).toBe('promotions');
  });

  it('staff CRUD + request association (venue_id + status pending) via a direct write', async () => {
    // an owner + venue to associate with
    const owner = await freshUser();
    const venue = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
    await supaAuth.signOut();

    await freshUser();
    const s = await artists.createStaffProfile({
      full_name: `Thabo ${rid()}`, city: 'PTA', experience_years: 3,
      specialties: ['bar'], photo_url: 'https://cdn/s',
    });
    expect(s.photo_url).toBe('https://cdn/s');
    expect(s.association_status).toBe('none');

    const req = await artists.updateStaffProfile(s.id, {
      venue_id: venue.id, venue_name: 'ignored', association_status: 'pending',
    });
    expect(req.association_status).toBe('pending');
    expect(req.venue_id).toBe(venue.id);
    expect(req.venue_name).toBeTruthy(); // embedded from venues(name)

    // a staff member cannot self-approve (guard_staff_assoc)
    await expect(artists.updateStaffProfile(s.id, { association_status: 'approved' }))
      .rejects.toThrow(/set by the venue/i);
    void owner;
  });

  it.skipIf(!SVC)('media: photo_path / cover_path read back as public URLs; a Supabase URL writes back as a path', async () => {
    const u = await freshUser();
    const a = await artists.createArtist({ stage_name: `Px ${rid()}` });
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });

    const path = `media/artists/${a.id}/photo.png`;
    await svc.from('artists').update({ photo_path: path, cover_path: 'https://media.base44.com/legacy.png' }).eq('id', a.id);
    const got = await artists.getArtist(a.id);
    expect(got.photo_url).toBe(`${URL}/storage/v1/object/public/${path}`);
    expect(got.cover_url).toBe('https://media.base44.com/legacy.png'); // legacy URL untouched

    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(u.email, 'password123');
    await artists.updateArtist(a.id, { photo_url: `${URL}/storage/v1/object/public/uploads/${u.id}/x.png` });
    const { data: row } = await svc.from('artists').select('photo_path').eq('id', a.id).single();
    expect(row!.photo_path).toBe(`uploads/${u.id}/x.png`);
  });
});

describe.skipIf(!canRun)('artists provider — respondStaffAssociation (Edge Function)', () => {
  it('the venue business owner approves; a stranger is refused; approval sets the fields', async () => {
    const owner = await freshUser();
    const venue = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
    await supaAuth.signOut();

    const staffUser = await freshUser();
    const s = await artists.createStaffProfile({ full_name: `Sipho ${rid()}` });
    await artists.updateStaffProfile(s.id, { venue_id: venue.id, association_status: 'pending' });
    await supaAuth.signOut();

    // a stranger cannot approve
    await freshUser();
    await expect(artists.respondStaffAssociation({ staffProfileId: s.id, action: 'approve' }))
      .rejects.toThrow(/not authorized/i);
    await supaAuth.signOut();

    // the venue's business owner can
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(owner.email, 'password123');
    const res = await artists.respondStaffAssociation({ staffProfileId: s.id, action: 'approve' });
    expect(res.staff.association_status).toBe('approved');
    expect(res.staff.approved_by).toBe(owner.id);
    expect(res.staff.approved_at).toBeTruthy();
    // documented coupling (Step 9): approval also verifies the staff member
    expect(res.staff.verification_status).toBe('verified');
    expect(res.staff.verified).toBe(true);
    void staffUser;
  });
});
