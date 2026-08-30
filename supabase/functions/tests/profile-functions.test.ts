/**
 * Phase 1 Step 6b — updateMyProfile / deactivateMyAccount Edge Functions,
 * exercised against the real local edge runtime + Postgres.
 *
 * Auto-skips unless `npx supabase start` is up. A service-role key
 * (`SUPABASE_SERVICE_ROLE_KEY` in the shell) is used ONLY by the test to seed and
 * assert DB state — it never reaches the functions or the browser bundle.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const ANON = process.env.SUPABASE_ANON_KEY as string;
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;

const fnUp = await fetch(`${URL}/functions/v1/updateMyProfile`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);

const canRun = fnUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 9);

async function callFn(name: string, body: unknown, token?: string | null) {
  const res = await fetch(`${URL}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) as { user?: Record<string, unknown>; error?: string } | null };
}

describe.skipIf(!canRun)('Step 6b Edge Functions (local stack)', () => {
  let anon: SupabaseClient;
  let svc: SupabaseClient;

  async function newUser() {
    const email = `fn_${rid()}@vibes.test`;
    await anon.auth.signUp({ email, password: 'password123' });
    // capture the token string; don't sign out (that would revoke the session)
    const { data } = await anon.auth.signInWithPassword({ email, password: 'password123' });
    return { email, token: data.session!.access_token, id: data.user!.id };
  }
  const dbRow = (id: string) =>
    svc.from('profiles').select('*').eq('id', id).single().then((r) => r.data as Record<string, unknown>);

  beforeAll(() => {
    anon = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    svc = createClient(URL, SVC as string, { auth: { persistSession: false, autoRefreshToken: false } });
  });

  /* ---------------------------------------------------------------- updateMyProfile */

  it('1 · unauthenticated update → 401', async () => {
    const r = await callFn('updateMyProfile', { display_name: 'X' }, null);
    expect(r.status).toBe(401);
    expect(r.body?.error).toBe('Unauthorized');
  });

  it('1b · a forged / anon-only token → 401', async () => {
    const r = await callFn('updateMyProfile', { display_name: 'X' }, ANON);
    expect(r.status).toBe(401);
  });

  it('2 · authenticated user updates their own allowed fields', async () => {
    const u = await newUser();
    const r = await callFn('updateMyProfile', {
      display_name: 'Renamed', city: 'Cape Town', bio: 'hello',
      music_tastes: ['Amapiano'], avatar_url: 'https://cdn/x.png', primary_role: 'dj',
    }, u.token);
    expect(r.status).toBe(200);
    expect(r.body?.user?.display_name).toBe('Renamed');

    const row = await dbRow(u.id);
    expect(row.display_name).toBe('Renamed');
    expect(row.city).toBe('Cape Town');
    expect(row.avatar_path).toBe('https://cdn/x.png');   // avatar_url → avatar_path
    expect(row.music_tastes).toEqual(['Amapiano']);
    expect(row.primary_role).toBe('dj');
  });

  it('3 · protected fields are ignored; a protected-only patch → 400', async () => {
    const u = await newUser();
    await svc.from('profiles').update({ coin_balance: 40, is_verified: true, status: 'active' }).eq('id', u.id);

    const only = await callFn('updateMyProfile', {
      id: '00000000-0000-0000-0000-000000000000',
      coin_balance: 999999, is_verified: false, status: 'banned',
      role: 'admin', roles: ['admin'], verification_type: 'x',
      created_at: '2000-01-01', updated_at: '2000-01-01',
    }, u.token);
    expect(only.status).toBe(400);
    expect(only.body?.error).toBe('No permitted fields to update');

    const mixed = await callFn('updateMyProfile', { bio: 'new bio', coin_balance: 1, is_verified: false, status: 'banned' }, u.token);
    expect(mixed.status).toBe(200);

    const row = await dbRow(u.id);
    expect(row.bio).toBe('new bio');
    expect(Number(row.coin_balance)).toBe(40);   // 5 · unchanged
    expect(row.is_verified).toBe(true);          // 6 · unchanged
    expect(row.status).toBe('active');           // 7 · unchanged
  });

  it('4 · a client-supplied id cannot redirect the write to another user', async () => {
    const victim = await newUser();
    const attacker = await newUser();
    const before = await dbRow(victim.id);

    const r = await callFn('updateMyProfile', { id: victim.id, user_id: victim.id, display_name: 'PWNED' }, attacker.token);
    expect(r.status).toBe(200); // it just updates the attacker's own row

    expect((await dbRow(victim.id)).display_name).toBe(before.display_name);
    expect((await dbRow(attacker.id)).display_name).toBe('PWNED');
  });

  it('8 · primary_role is validated against the CHECK set; roles[] never applies', async () => {
    const u = await newUser();
    const bad = await callFn('updateMyProfile', { primary_role: 'wizard' }, u.token);
    expect(bad.status).toBe(400); // filtered out → nothing left

    await callFn('updateMyProfile', { primary_role: 'promoter' }, u.token);
    const row = await dbRow(u.id);
    expect(row.primary_role).toBe('promoter');

    const rolesRows = await svc.from('user_roles').select('role').eq('user_id', u.id);
    expect(rolesRows.data ?? []).toHaveLength(0);
  });

  it('· invalid JSON body → 400', async () => {
    const u = await newUser();
    const res = await fetch(`${URL}/functions/v1/updateMyProfile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u.token}` },
      body: '["not","an","object"]',
    });
    expect(res.status).toBe(400);
  });

  /* ------------------------------------------------------------- deactivateMyAccount */

  it('9 · deactivateMyAccount affects only the authenticated user', async () => {
    const u = await newUser();
    const other = await newUser();
    const r = await callFn('deactivateMyAccount', { reason: 'taking a break' }, u.token);
    expect(r.status).toBe(200);

    expect((await dbRow(u.id)).status).toBe('deactivated');
    expect((await dbRow(u.id)).deactivation_reason).toBe('taking a break');
    expect((await dbRow(other.id)).status).toBe('active');
  });

  it('10 · unauthenticated deactivate → 401', async () => {
    const r = await callFn('deactivateMyAccount', { reason: 'x' }, null);
    expect(r.status).toBe(401);
    expect(r.body?.error).toBe('Unauthorized');
  });

  it('11 · a client-supplied id cannot deactivate someone else', async () => {
    const victim = await newUser();
    const attacker = await newUser();

    const r = await callFn('deactivateMyAccount', { reason: 'not mine', user_id: victim.id, id: victim.id }, attacker.token);
    expect(r.status).toBe(200);

    expect((await dbRow(victim.id)).status).toBe('active');       // untouched
    expect((await dbRow(attacker.id)).status).toBe('deactivated'); // the caller
  });

  it('· reason is capped at 500 chars (Base44 parity)', async () => {
    const u = await newUser();
    await callFn('deactivateMyAccount', { reason: 'z'.repeat(900) }, u.token);
    expect(((await dbRow(u.id)).deactivation_reason as string).length).toBe(500);
  });

  /* ------------------------------------------------------------------ RLS unchanged */

  it('12 · direct client UPDATE of profiles is still blocked (RLS not weakened)', async () => {
    const u = await newUser();
    const client = createClient(URL, ANON, { auth: { persistSession: false } });
    await client.auth.signInWithPassword({ email: u.email, password: 'password123' });

    const { data } = await client.from('profiles').update({ bio: 'direct' }).eq('id', u.id).select('*');
    expect(data ?? []).toHaveLength(0); // policy is admin-only → 0 rows

    const { error } = await client.from('user_roles').insert({ user_id: u.id, role: 'admin' });
    expect(error).toBeTruthy(); // no client INSERT policy
  });
});
