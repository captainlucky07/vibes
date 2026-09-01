import { describe, it, expect, afterEach } from 'vitest';

import * as tonight from './supabase';
import * as venues from '../venues/supabase';
import * as events from '../events/supabase';
import * as posts from '../posts/supabase';
import * as checkins from '../checkins/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';
import { rankTonight, isTonightEvent, lifecycleStatus, LIFECYCLE } from '@/lib/tonight';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('tonight provider — contract, composition, no secret / direct-import leak', () => {
  it('exposes exactly the Step 3 contract, and base44 declares the same function', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    expect(Object.keys(tonight).sort()).toEqual(['getTonightFeed']);
    // read base44.ts as text — importing it would boot the Base44 SDK client
    const b44 = readFileSync(join(process.cwd(), 'src/services/tonight/base44.ts'), 'utf8');
    expect(b44).toMatch(/export\s+async\s+function\s+getTonightFeed\b/);
  });

  it('the tonight service source has no server secret, and adds no RPC / Edge Function / direct table access', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/tonight', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
    const src = readFileSync(join(process.cwd(), 'src/services/tonight/supabase.ts'), 'utf8');
    // Tonight is pure orchestration: it only calls the already-migrated sibling
    // providers. It must NOT open its own table query, RPC, or Edge Function.
    expect(src, 'no Edge Function').not.toMatch(/functions\s*\.invoke/);
    expect(src, 'no RPC').not.toMatch(/\.rpc\(/);
    expect(src, 'no getSupabase / raw client').not.toMatch(/getSupabase|createClient/);
    expect(src, 'no direct table access').not.toMatch(/\bfrom\(['"][a-z_]+['"]\)/);
    // it composes exactly the five migrated source domains
    for (const dep of ['../venues/supabase', '../events/supabase', '../artists/supabase',
      '../posts/supabase', '../checkins/supabase']) {
      expect(src, `composes ${dep}`).toContain(`from '${dep}'`);
    }
  });

  it('ranking is not imported or re-implemented here — it stays client-side in Home.jsx', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/tonight/supabase.ts'), 'utf8');
    // no `import ... from '.../lib/tonight'` — a doc-comment mention of the file is fine
    expect(src, 'the ranking library is never imported into the provider')
      .not.toMatch(/^\s*import[^\n]*lib\/tonight/m);
    expect(src, 'no ranking function is called here')
      .not.toMatch(/\b(rankTonight|lifecycleStatus|trendingScore|isTonightEvent)\s*\(/);
  });

  it('only Home.jsx imports @/services/tonight; nothing outside the seam imports the raw supabase module', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    const importers: string[] = [];
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      if (/@\/services\/tonight/.test(src)) importers.push(f.replace(/\\/g, '/'));
      expect(src, `${f} must not import services/tonight/supabase directly`)
        .not.toMatch(/services\/tonight\/supabase/);
    }
    expect(importers).toEqual([expect.stringMatching(/src\/pages\/Home\.jsx$/)]);
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_tonight;
    delete process.env.VITE_BACKEND_tonight;
    expect(backendFor('tonight')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_tonight = saved;
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` + Edge Runtime (auto-skips)       */
/*                                                                            */
/*  `getTonightFeed` returns GLOBAL top-N lists (60 venues by -vibe_score, 80  */
/*  events by -start_time, …). To assert a freshly-seeded row appears in the   */
/*  feed on an accumulated CI database, the SVC-gated tests pin it to the top  */
/*  of its sort window with the service role. Ordering / RLS claims that don't */
/*  need that run without SVC.                                                 */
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
const iso = (offsetMin: number) => new Date(Date.now() + offsetMin * 60_000).toISOString();
const FAR_FUTURE = () => iso(60 * 24 * 400); // ~400 days — top of any `-start_time` list

async function admin() {
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(URL, SVC as string, { auth: { persistSession: false } });
}

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
  __resetSupabaseClient();
});

async function ownerWithVenue(city = 'Pretoria') {
  const email = `tn_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  const venue = await venues.createVenue({ name: `V ${rid()}`, city, type: 'club' });
  return { email, id: me.id as string, venueId: venue.id };
}

describe.skipIf(!canRun)('tonight provider against local Supabase', () => {
  it.skipIf(!SVC)('getTonightFeed returns the identical 6-list shape with Base44-named fields', async () => {
    const o = await ownerWithVenue();
    const ev = await events.createEvent({
      title: `Ev ${rid()}`, venue_id: o.venueId, music_genre: 'amapiano', has_tables: true,
      start_time: iso(90), end_time: iso(300), publication_status: 'published',
    });
    await posts.createPost({ type: 'photo', caption: 'vibes', venue_id: o.venueId, event_id: ev.id, status: 'active' });
    await checkins.checkIn({ venueId: o.venueId, eventId: ev.id });

    // pin the venue / event to the top of their sort windows on an accumulated DB
    const svc = await admin();
    await svc.from('venues').update({ vibe_score: 1_000_000 }).eq('id', o.venueId);
    await svc.from('events').update({ start_at: FAR_FUTURE() }).eq('id', ev.id);

    const feed = await tonight.getTonightFeed({ city: 'Pretoria' });

    // exact shape parity with the Base44 implementation
    expect(Object.keys(feed).sort()).toEqual(
      ['artists', 'checkIns', 'eventArtists', 'events', 'posts', 'venues'].sort(),
    );
    for (const k of Object.keys(feed) as (keyof typeof feed)[]) expect(Array.isArray(feed[k])).toBe(true);

    // the venue comes back with Base44 field names via venues/supabase's mapper
    const v = feed.venues.find((x) => x.id === o.venueId);
    expect(v, 'seeded venue is in the feed').toBeTruthy();
    expect(v).toMatchObject({ city: 'Pretoria' });
    expect(typeof v!.vibe_score).toBe('number');

    // the published event: `start_time` (aliased from start_at), `created_date`, raw signals present
    const e = feed.events.find((x) => x.id === ev.id) as Record<string, unknown> | undefined;
    expect(e, 'published event is in the feed').toBeTruthy();
    expect(typeof e!.start_time).toBe('string');
    expect(Number.isNaN(Date.parse(e!.start_time as string))).toBe(false);
    expect(e!.created_date).toBeTruthy();
    expect(e!.music_genre).toBe('amapiano');
    expect(e!.has_tables).toBe(true);
    expect(Number(e!.views ?? 0)).toBe(0);

    // the check-in and the post are in the feed with Base44 shapes (both are the newest → within limit)
    const c = feed.checkIns.find((x) => (x as Record<string, unknown>).venue_id === o.venueId);
    expect(c, 'check-in is in the feed').toBeTruthy();
    expect((c as Record<string, unknown>).created_date).toBeTruthy();
    expect(feed.posts.some((p) => (p as Record<string, unknown>).event_id === ev.id)).toBe(true);
  });

  it('the ranking library consumes the composed feed without error, and the result is sorted by rank', async () => {
    await ownerWithVenue();
    const feed = await tonight.getTonightFeed({ city: 'Pretoria' });
    const venueById = Object.fromEntries(feed.venues.map((v) => [v.id, v]));
    const ranked = rankTonight(feed.events, { user: null, signals: {}, venueById });

    expect(Array.isArray(ranked)).toBe(true);
    for (const r of ranked) {
      expect(Number.isNaN(r.rank)).toBe(false);
      expect(Object.values(LIFECYCLE)).toContain(r.lifecycle);
    }
    for (let i = 1; i < ranked.length; i += 1) {
      expect(ranked[i - 1].rank).toBeGreaterThanOrEqual(ranked[i].rank);
    }
  });

  it('lifecycle ranking is correct on the provider’s event shape — LIVE outranks STARTING_SOON', async () => {
    const o = await ownerWithVenue();
    const live = await events.createEvent({
      title: `LIVE ${rid()}`, venue_id: o.venueId, start_time: iso(-20), end_time: iso(120),
      publication_status: 'published',
    });
    const soon = await events.createEvent({
      title: `SOON ${rid()}`, venue_id: o.venueId, start_time: iso(45), publication_status: 'published',
    });

    const [liveRec, soonRec, venue] = await Promise.all([
      events.getEvent(live.id), events.getEvent(soon.id), venues.getVenue(o.venueId),
    ]);
    const venueById = { [venue.id]: venue };

    expect(isTonightEvent(liveRec, new Date(), 'Africa/Johannesburg')).toBe(true);
    expect(isTonightEvent(soonRec, new Date(), 'Africa/Johannesburg')).toBe(true);

    const ranked = rankTonight([soonRec, liveRec], { user: null, signals: {}, venueById });
    expect(ranked[0].event.id).toBe(live.id);
    expect(ranked[0].lifecycle).toBe(LIFECYCLE.LIVE);
    expect(ranked[1].lifecycle).toBe(lifecycleStatus(soonRec));
    expect(ranked[1].lifecycle).toBe(LIFECYCLE.STARTING_SOON);
  });

  it.skipIf(!SVC)('a draft event does not leak into another user’s feed — source-domain RLS holds', async () => {
    const o = await ownerWithVenue('Durban');
    const draft = await events.createEvent({
      title: `Secret ${rid()}`, venue_id: o.venueId, start_time: iso(120), publication_status: 'draft',
    });
    // pin it to the top of `-start_time` so, if it were visible, it WOULD be in the feed
    const svc = await admin();
    await svc.from('events').update({ start_at: FAR_FUTURE() }).eq('id', draft.id);

    // the owner sees their own unpublished event (events_select: owns_venue)
    const ownerFeed = await tonight.getTonightFeed();
    expect(ownerFeed.events.some((e) => e.id === draft.id)).toBe(true);

    // a different, unrelated user does not — RLS filters it out of every source list
    await supaAuth.signOut();
    __resetSupabaseClient();
    await ownerWithVenue('Durban');
    const strangerFeed = await tonight.getTonightFeed();
    expect(strangerFeed.events.some((e) => e.id === draft.id)).toBe(false);
  });
});
