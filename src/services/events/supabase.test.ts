import { describe, it, expect, afterEach } from 'vitest';

import * as events from './supabase';
import * as venues from '../venues/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('events provider — contract, delegation, no secret / direct-import leak', () => {
  it('exposes the full Step 3 contract', () => {
    expect(Object.keys(events).sort()).toEqual([
      'createCommunityEvent', 'createEvent', 'createEventArtist', 'getEvent',
      'listCommunityEvents', 'listEventArtists', 'listEvents',
      'respondEventArtist', 'updateCommunityEvent', 'updateEvent',
    ].sort());
  });

  it('CommunityEvent is still delegated to base44; EventArtist is native Supabase (Step 9)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/events/supabase.ts'), 'utf8');
    expect(src).toContain("import('./base44')");
    // CommunityEvent — still a thin lazy delegate to ./base44
    for (const fn of ['listCommunityEvents', 'createCommunityEvent', 'updateCommunityEvent'] as const) {
      expect(typeof events[fn], `${fn} must be callable`).toBe('function');
      expect(src, `${fn} delegates to base44`).toMatch(new RegExp(`m\\.${fn}\\(`));
    }
    // EventArtist — native here now (artists migrated in Step 9). No base44 delegation.
    for (const fn of ['listEventArtists', 'createEventArtist', 'respondEventArtist'] as const) {
      expect(typeof events[fn], `${fn} must be callable`).toBe('function');
      expect(src, `${fn} must not delegate to base44`).not.toMatch(new RegExp(`m\\.${fn}\\(`));
    }
    expect(src, 'listEventArtists is a direct query').toContain('export async function listEventArtists');
    expect(src, 'createEventArtist is a direct RLS insert').toContain('export async function createEventArtist');
    expect(src, 'respondEventArtist goes through the Edge Function')
      .toMatch(/functions\.invoke<[^>]*>\('respondEventArtist'/);
    // the 4 venue-Event functions are implemented natively here
    for (const fn of ['listEvents', 'getEvent', 'createEvent', 'updateEvent'] as const) {
      expect(src).toContain(`export async function ${fn}`);
    }
  });

  it('the events service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/events', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('no component / page imports the events Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/events/supabase`).not.toMatch(/services\/events\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
      expect(src, `${f} must not call functions.invoke`).not.toMatch(/functions\.invoke/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_events;
    delete process.env.VITE_BACKEND_events;
    expect(backendFor('events')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_events = saved;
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
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
});

async function ownerWithVenue() {
  const email = `ev_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  const venue = await venues.createVenue({ name: `V ${rid()}`, city: 'JHB', type: 'club' });
  return { email, id: me.id as string, venueId: venue.id };
}
async function grantAdmin(userId: string) {
  const { createClient } = await import('@supabase/supabase-js');
  const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
  const { error } = await svc.from('user_roles').insert({ user_id: userId, role: 'admin' });
  if (error) throw error;
}

describe.skipIf(!canRun)('events provider against local Supabase', () => {
  it('createEvent (direct RLS) then getEvent — venue_name embedded, start_time mapped', async () => {
    const o = await ownerWithVenue();
    const start = inHours(30);
    const ev = await events.createEvent({
      title: `Night ${rid()}`, venue_id: o.venueId, start_time: start, end_time: inHours(35),
      music_genre: 'Amapiano', publication_status: 'published', flyer_url: 'https://cdn/f.png',
      has_tickets: true, price_from: 120,
    });
    expect(ev.id).toBeTruthy();
    expect(ev.start_time).toBe(start);            // ISO instant preserved, aliased from start_at
    expect(ev.flyer_url).toBe('https://cdn/f.png');
    expect(ev.venue_name).toMatch(/^V /);         // embedded from venues(name)
    expect(ev.featured).toBe(false);              // default

    const got = await events.getEvent(ev.id);
    expect(got.title).toBe(ev.title);
    expect(new Date(got.start_time!).getTime()).toBe(Date.parse(start));
  });

  it('listEvents — published visible to anon; drafts hidden; sort + filter', async () => {
    const o = await ownerWithVenue();
    const pub = await events.createEvent({ title: `Pub ${rid()}`, venue_id: o.venueId, start_time: inHours(20), publication_status: 'published' });
    const draft = await events.createEvent({ title: `Draft ${rid()}`, venue_id: o.venueId, start_time: inHours(10), publication_status: 'draft' });

    // owner sees both (filter by venue)
    const mine = await events.listEvents({ where: { venue_id: o.venueId }, sort: '-start_time', limit: 50 });
    expect(mine.map((e) => e.id).sort()).toEqual([pub.id, draft.id].sort());

    await supaAuth.signOut();
    __resetSupabaseClient();
    const anon = await events.listEvents({ sort: '-start_time', limit: 200 });
    expect(anon.some((e) => e.id === pub.id)).toBe(true);
    expect(anon.some((e) => e.id === draft.id)).toBe(false); // RLS hides the draft
  });

  it('updateEvent — owner can publish / edit; a non-owner cannot (IDOR)', async () => {
    const o = await ownerWithVenue();
    const ev = await events.createEvent({ title: `E ${rid()}`, venue_id: o.venueId, start_time: inHours(24), publication_status: 'draft' });
    const up = await events.updateEvent(ev.id, { publication_status: 'published', description: 'now live' });
    expect(up.publication_status).toBe('published');
    expect(up.description).toBe('now live');

    await supaAuth.signOut();
    const other = await ownerWithVenue();
    await expect(events.updateEvent(ev.id, { title: 'PWNED' })).rejects.toThrow(/not permitted/i);
    void other;
  });

  it('updateEvent — the owner cannot escalate featured (guard_events)', async () => {
    const o = await ownerWithVenue();
    const ev = await events.createEvent({ title: `F ${rid()}`, venue_id: o.venueId, start_time: inHours(24) });
    await expect(events.updateEvent(ev.id, { featured: true })).rejects.toThrow(/server-controlled/i);
  });

  it('createEvent — featured / counters / id in the payload are dropped', async () => {
    const o = await ownerWithVenue();
    const ev = await events.createEvent({
      title: `X ${rid()}`, venue_id: o.venueId, start_time: inHours(24),
      featured: true, views: 999, saves: 999, shares: 999, id: '00000000-0000-0000-0000-000000000000',
    } as Record<string, unknown>);
    expect(ev.featured).toBe(false);
    expect(Number(ev.views ?? 0)).toBe(0);
    expect(ev.id).not.toBe('00000000-0000-0000-0000-000000000000');
  });

  it.skipIf(!SVC)('updateEvent — an admin CAN set featured', async () => {
    const o = await ownerWithVenue();
    const ev = await events.createEvent({ title: `A ${rid()}`, venue_id: o.venueId, start_time: inHours(24) });
    await grantAdmin(o.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(o.email, 'password123');
    const up = await events.updateEvent(ev.id, { featured: true });
    expect(up.featured).toBe(true);
  });

  it.skipIf(!SVC)('media: flyer_path / photos read back as public URLs; a Supabase URL writes back as a path', async () => {
    const o = await ownerWithVenue();
    const ev = await events.createEvent({ title: `M ${rid()}`, venue_id: o.venueId, start_time: inHours(24) });
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });

    const path = `media/events/${ev.id}/flyer.png`;
    await svc.from('events').update({ flyer_path: path, photos: [path, 'https://media.base44.com/x.png'] }).eq('id', ev.id);
    const got = await events.getEvent(ev.id);
    expect(got.flyer_url).toBe(`${URL}/storage/v1/object/public/${path}`);
    expect(got.photos?.[0]).toBe(`${URL}/storage/v1/object/public/${path}`);
    expect(got.photos?.[1]).toBe('https://media.base44.com/x.png'); // legacy URL untouched

    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(o.email, 'password123');
    await events.updateEvent(ev.id, { flyer_url: `${URL}/storage/v1/object/public/uploads/${o.id}/f.png` });
    const { data: row } = await svc.from('events').select('flyer_path').eq('id', ev.id).single();
    expect(row!.flyer_path).toBe(`uploads/${o.id}/f.png`);
  });
});
