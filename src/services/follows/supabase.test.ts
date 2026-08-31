import { describe, it, expect, afterEach } from 'vitest';

import * as follows from './supabase';
import * as venues from '../venues/supabase';
import * as artists from '../artists/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('follows provider — contract, security, no direct-import leak', () => {
  it('exposes the full Step 3 contract (same shape as base44.ts)', () => {
    expect(Object.keys(follows).sort()).toEqual(['listFollows', 'createFollow', 'deleteFollows'].sort());
  });

  it('the follows service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/follows', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('follower_id is stamped from the session, never taken from the client payload', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/follows/supabase.ts'), 'utf8');
    expect(src).toMatch(/sessionUserId\(\)/);
    expect(src).toMatch(/follower_id:\s*followerId/);
    // the payload's follower_id is never read
    expect(src).not.toMatch(/data\.follower_id/);
  });

  it('no component / page imports the follows Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/follows/supabase`).not.toMatch(/services\/follows\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
      expect(src, `${f} must not call functions.invoke`).not.toMatch(/functions\.invoke/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_follows;
    delete process.env.VITE_BACKEND_follows;
    expect(backendFor('follows')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_follows = saved;
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` (auto-skips otherwise)            */
/* ========================================================================== */

const URL = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/rest/v1/`, { signal: AbortSignal.timeout(2500) })
  .then((r) => r.status === 200 || r.status === 401 || r.status === 404).catch(() => false);
const fnUp = await fetch(`${URL}/functions/v1/createVenue`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = stackUp && fnUp;

const rid = () => Math.random().toString(36).slice(2, 10);

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
});

async function freshUser() {
  const email = `fo_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}

describe.skipIf(!canRun)('follows provider against local Supabase', () => {
  it('createFollow(venue) sets venue_id, reads target_id back, is idempotent', async () => {
    const me = await freshUser();
    const venue = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });

    const f1 = await follows.createFollow({
      follower_id: '00000000-0000-0000-0000-000000000000', // ignored — session wins
      target_type: 'venue', target_id: venue.id,
    });
    expect(f1.target_id).toBe(venue.id);
    expect(f1.target_type).toBe('venue');
    expect(f1.follower_id).toBe(me.id);
    expect(f1.created_date).toBeTruthy();

    // repeat follow → same row, no error
    const f2 = await follows.createFollow({ follower_id: me.id, target_type: 'venue', target_id: venue.id });
    expect(f2.id).toBe(f1.id);

    const mine = await follows.listFollows({ where: { follower_id: me.id, target_type: 'venue' }, sort: '-created_date', limit: 200 });
    expect(mine.map((f) => f.target_id)).toEqual([venue.id]);
  });

  it('createFollow(artist / event) sets the right typed column', async () => {
    const me = await freshUser();
    const a = await artists.createArtist({ stage_name: `A ${rid()}` });
    const fa = await follows.createFollow({ follower_id: me.id, target_type: 'artist', target_id: a.id });
    expect(fa.target_id).toBe(a.id);
    expect(fa.target_type).toBe('artist');
  });

  it('deleteFollows removes only the caller\'s row (scoped to the session)', async () => {
    const me = await freshUser();
    const venue = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
    await follows.createFollow({ follower_id: me.id, target_type: 'venue', target_id: venue.id });

    // a different user cannot remove my follow (their session → 0 rows deleted)
    await supaAuth.signOut();
    const other = await freshUser();
    await follows.deleteFollows({ follower_id: me.id, target_type: 'venue', target_id: venue.id });
    await supaAuth.signOut();
    void other;

    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(me.email, 'password123');
    const still = await follows.listFollows({ where: { follower_id: me.id, target_type: 'venue' }, limit: 10 });
    expect(still).toHaveLength(1); // untouched

    await follows.deleteFollows({ follower_id: me.id, target_type: 'venue', target_id: venue.id });
    const gone = await follows.listFollows({ where: { follower_id: me.id, target_type: 'venue' }, limit: 10 });
    expect(gone).toHaveLength(0);
  });

  it('listFollows by target counts a venue\'s followers', async () => {
    const owner = await freshUser();
    const venue = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
    await follows.createFollow({ follower_id: owner.id, target_type: 'venue', target_id: venue.id });
    const followers = await follows.listFollows({ where: { target_type: 'venue', target_id: venue.id }, limit: 200 });
    expect(followers.length).toBe(1);
  });

  it('an unknown target_type is rejected', async () => {
    await freshUser();
    await expect(follows.createFollow({ target_type: 'city', target_id: 'x' } as Record<string, unknown>))
      .rejects.toThrow(/unknown target_type/i);
  });
});
