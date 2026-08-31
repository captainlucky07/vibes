import { describe, it, expect, afterEach } from 'vitest';

import * as reviews from './supabase';
import * as venues from '../venues/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('reviews provider — contract, security, no direct-import leak', () => {
  it('exposes the full Step 3 contract (same shape as base44.ts)', () => {
    expect(Object.keys(reviews).sort()).toEqual(['listReviews', 'createReview'].sort());
  });

  it('the reviews service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/reviews', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('author_id is stamped from the session; text<->body is mapped', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/reviews/supabase.ts'), 'utf8');
    expect(src).toMatch(/author_id:\s*await sessionUserId\(\)/);
    expect(src).not.toMatch(/data\.author_id/);
    expect(src).toMatch(/text:\s*'body'/); // WRITE_ALIAS
  });

  it('no component / page imports the reviews Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/reviews/supabase`).not.toMatch(/services\/reviews\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_reviews;
    delete process.env.VITE_BACKEND_reviews;
    expect(backendFor('reviews')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_reviews = saved;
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

async function svcClient() {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(URL, SVC as string, { auth: { persistSession: false } });
}

async function freshUser(display?: string) {
  const email = `rv_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  const name = display ?? `Reviewer ${rid()}`;
  if (SVC) {
    const svc = await svcClient();
    await svc.from('profiles').update({ display_name: name }).eq('id', me.id as string);
  }
  return { email, id: me.id as string, display: name };
}
async function seedVenueAsOwner() {
  await freshUser();
  const v = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
  await supaAuth.signOut();
  __resetSupabaseClient();
  return v;
}

describe.skipIf(!canRun)('reviews provider against local Supabase', () => {
  it('createReview stamps author_id + maps text->body; another user\'s listReviews still derives user_name', async () => {
    const venue = await seedVenueAsOwner();
    const me = await freshUser('Kea Mokoena');

    const created = await reviews.createReview({
      venue_id: venue.id, rating: 5, text: 'Rooftop views, great sound.',
      author_id: '00000000-0000-0000-0000-000000000000', // ignored
    } as Record<string, unknown>);
    expect(created.user_id).toBe(me.id);
    expect(created.text).toBe('Rooftop views, great sound.');
    expect(created.rating).toBe(5);

    // a DIFFERENT user views the venue's reviews — `profiles_select` blocks a
    // direct profiles read, so `user_name` must come via `profiles_public`.
    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    const list = await reviews.listReviews({ where: { venue_id: venue.id, status: 'active' }, sort: '-created_date', limit: 30 });
    expect(list).toHaveLength(1);
    expect(list[0].text).toBe('Rooftop views, great sound.');
    expect(list[0].user_id).toBe(me.id);
    expect(list[0].created_date).toBeTruthy();
    // profiles_public.display_name is coalesce(display_name, email-prefix, '') → always non-empty here
    expect(typeof list[0].user_name).toBe('string');
    expect((list[0].user_name as string).length).toBeGreaterThan(0);
    if (SVC) expect(list[0].user_name).toBe('Kea Mokoena');
  });

  it('a second review for the same venue by the same author → clean "already reviewed" error', async () => {
    const venue = await seedVenueAsOwner();
    await freshUser();
    await reviews.createReview({ venue_id: venue.id, rating: 4, text: 'good' });
    await expect(reviews.createReview({ venue_id: venue.id, rating: 3, text: 'changed my mind' }))
      .rejects.toThrow(/already reviewed this venue/i);
  });

  it('a rating outside 1–5 → clean error', async () => {
    const venue = await seedVenueAsOwner();
    await freshUser();
    await expect(reviews.createReview({ venue_id: venue.id, rating: 9, text: 'nope' }))
      .rejects.toThrow(/between 1 and 5/i);
  });

  it.skipIf(!SVC)('a hidden review is invisible to a different user, visible to its author', async () => {
    const venue = await seedVenueAsOwner();
    const author = await freshUser();
    const r = await reviews.createReview({ venue_id: venue.id, rating: 2, text: 'meh' });

    // moderator hides it (service role stands in for the moderation action)
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
    await svc.from('reviews').update({ status: 'hidden' }).eq('id', r.id);

    // the author still sees their own hidden review
    const mine = await reviews.listReviews({ where: { venue_id: venue.id }, limit: 30 });
    expect(mine.some((x) => x.id === r.id)).toBe(true);

    // a stranger does not
    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    const theirs = await reviews.listReviews({ where: { venue_id: venue.id }, limit: 30 });
    expect(theirs.some((x) => x.id === r.id)).toBe(false);
    void author;
  });
});
