/**
 * Phase 1 Step 7 — the `createVenue` Edge Function, against the real local edge
 * runtime + Postgres. Auto-skips unless `npx supabase start` is up.
 *
 * A service-role key (`SUPABASE_SERVICE_ROLE_KEY` in the shell) is used ONLY by
 * the test to seed / assert DB state — it never reaches the function.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const ANON = process.env.SUPABASE_ANON_KEY as string;
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;

const fnUp = await fetch(`${URL}/functions/v1/createVenue`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = fnUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 9);

async function callFn(body: unknown, token?: string | null) {
  const res = await fetch(`${URL}/functions/v1/createVenue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) as { venue?: Record<string, unknown>; error?: string } | null };
}

describe.skipIf(!canRun)('createVenue Edge Function (local stack)', () => {
  let anon: SupabaseClient;
  let svc: SupabaseClient;

  async function newUser() {
    const email = `cv_${rid()}@vibes.test`;
    await anon.auth.signUp({ email, password: 'password123' });
    const { data } = await anon.auth.signInWithPassword({ email, password: 'password123' });
    return { email, token: data.session!.access_token, id: data.user!.id };
  }

  beforeAll(() => {
    anon = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    svc = createClient(URL, SVC as string, { auth: { persistSession: false, autoRefreshToken: false } });
  });

  it('unauthenticated → 401', async () => {
    const r = await callFn({ name: 'X', city: 'Y' }, null);
    expect(r.status).toBe(401);
    expect(r.body?.error).toBe('Unauthorized');
  });

  it('anon-only token → 401', async () => {
    const r = await callFn({ name: 'X', city: 'Y' }, ANON);
    expect(r.status).toBe(401);
  });

  it('creates business + owner membership + venue for the verified caller', async () => {
    const u = await newUser();
    const r = await callFn({
      name: `Club ${rid()}`, city: 'Cape Town', type: 'lounge', description: 'nice',
      music_genres: ['House'], logo_url: 'https://cdn/l.png',
    }, u.token);
    expect(r.status).toBe(200);
    const v = r.body!.venue!;
    expect(v.name).toMatch(/^Club /);
    expect(v.type).toBe('lounge');
    expect(v.logo_path).toBe('https://cdn/l.png');
    expect(v.verified).toBe(false);
    expect(v.subscription_tier).toBe('free');

    const { data: mem } = await svc.from('business_members').select('role')
      .eq('business_id', v.business_id as string).eq('user_id', u.id).single();
    expect(mem?.role).toBe('business_owner');
    const { data: biz } = await svc.from('businesses').select('verification_status')
      .eq('id', v.business_id as string).single();
    expect(biz?.verification_status).toBe('none');
  });

  it('a second venue reuses the caller\'s existing business', async () => {
    const u = await newUser();
    const a = await callFn({ name: `A ${rid()}`, city: 'JHB' }, u.token);
    const b = await callFn({ name: `B ${rid()}`, city: 'JHB' }, u.token);
    expect(a.body!.venue!.business_id).toBe(b.body!.venue!.business_id);
  });

  it('protected / unknown fields are ignored', async () => {
    const u = await newUser();
    const r = await callFn({
      name: `P ${rid()}`, city: 'JHB',
      verified: true, featured: true, subscription_tier: 'premium',
      vibe_score: 999, follower_count: 999,
      business_id: '00000000-0000-0000-0000-000000000000',
      owner_id: '00000000-0000-0000-0000-000000000001',
      id: '00000000-0000-0000-0000-000000000002',
    }, u.token);
    expect(r.status).toBe(200);
    const v = r.body!.venue!;
    expect(v.verified).toBe(false);
    expect(v.featured).toBe(false);
    expect(v.subscription_tier).toBe('free');
    expect(Number(v.vibe_score)).toBe(0);
    expect(Number(v.follower_count)).toBe(0);
    expect(v.id).not.toBe('00000000-0000-0000-0000-000000000002');
    // the venue belongs to the caller's business, not the injected one
    const { data: mem } = await svc.from('business_members').select('user_id')
      .eq('business_id', v.business_id as string).eq('role', 'business_owner').single();
    expect(mem?.user_id).toBe(u.id);
  });

  it('name and city are required', async () => {
    const u = await newUser();
    expect((await callFn({ name: 'No City' }, u.token)).status).toBe(400);
    expect((await callFn({ city: 'No Name' }, u.token)).status).toBe(400);
  });

  it('an unknown type is coerced to club', async () => {
    const u = await newUser();
    const r = await callFn({ name: `T ${rid()}`, city: 'JHB', type: 'stadium' }, u.token);
    expect(r.body!.venue!.type).toBe('club');
  });

  it('invalid JSON body → 400', async () => {
    const u = await newUser();
    const res = await fetch(`${URL}/functions/v1/createVenue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u.token}` },
      body: '"nope"',
    });
    expect(res.status).toBe(400);
  });

  it('RLS is intact: the new owner still cannot self-verify their venue directly', async () => {
    const u = await newUser();
    const r = await callFn({ name: `R ${rid()}`, city: 'JHB' }, u.token);
    const venueId = r.body!.venue!.id as string;
    const userClient = createClient(URL, ANON, { auth: { persistSession: false } });
    await userClient.auth.signInWithPassword({ email: u.email, password: 'password123' });
    const { error } = await userClient.from('venues').update({ verified: true }).eq('id', venueId);
    expect(error?.message ?? '').toMatch(/server-controlled/i);
  });
});
