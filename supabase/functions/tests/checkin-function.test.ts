/**
 * Phase 1 Step 12 — the `awardCheckInCoins` Edge Function, against the real
 * local edge runtime + Postgres. Auto-skips unless `npx supabase start` is up.
 *
 * A service-role key (`SUPABASE_SERVICE_ROLE_KEY` in the shell) is used ONLY by
 * the test to seed / assert DB state — it never reaches the function. Callers
 * authenticate with a real user access token; the function derives identity
 * from that token alone.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const ANON = process.env.SUPABASE_ANON_KEY as string;
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;

const fnUp = await fetch(`${URL}/functions/v1/awardCheckInCoins`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = fnUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 9);

async function call(body: unknown, token?: string | null) {
  const res = await fetch(`${URL}/functions/v1/awardCheckInCoins`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) as Record<string, unknown> | null };
}

describe.skipIf(!canRun)('awardCheckInCoins Edge Function (local stack)', () => {
  let anon: SupabaseClient;
  let svc: SupabaseClient;

  async function newUser() {
    const email = `af_${rid()}@vibes.test`;
    await anon.auth.signUp({ email, password: 'password123' });
    const { data } = await anon.auth.signInWithPassword({ email, password: 'password123' });
    return { email, token: data.session!.access_token, id: data.user!.id };
  }
  async function newVenue() {
    const { data: biz } = await svc.from('businesses').insert({ legal_name: `Biz ${rid()}`, business_type: 'club' }).select('id').single();
    const { data: v } = await svc.from('venues').insert({ business_id: biz!.id, name: `V ${rid()}`, type: 'club', city: 'JHB' }).select('id, name').single();
    return v as { id: string; name: string };
  }
  const coinBalance = async (id: string) =>
    Number((await svc.from('profiles').select('coin_balance').eq('id', id).single()).data?.coin_balance ?? 0);
  const ledgerRows = async (id: string) =>
    (await svc.from('reward_ledger').select('*').eq('user_id', id)).data ?? [];

  beforeAll(() => {
    anon = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    svc = createClient(URL, SVC as string, { auth: { persistSession: false, autoRefreshToken: false } });
  });

  it('unauthenticated → 401; anon-only token → 401; bad payload → 400', async () => {
    expect((await call({ venue_id: 'x' }, null)).status).toBe(401);
    expect((await call({ venue_id: 'x' }, ANON)).status).toBe(401);
    const u = await newUser();
    expect((await call('nope', u.token)).status).toBe(400);
    expect((await call({}, u.token)).status).toBe(400); // venue_id required
  });

  it('unknown venue → 404; event not on the venue → 400', async () => {
    const u = await newUser();
    expect((await call({ venue_id: '00000000-0000-0000-0000-000000000000' }, u.token)).status).toBe(404);
    const v1 = await newVenue();
    const v2 = await newVenue();
    const { data: ev } = await svc.from('events').insert({
      kind: 'venue', venue_id: v2.id, title: `E ${rid()}`, start_at: new Date(Date.now() + 864e5).toISOString(),
    }).select('id').single();
    const r = await call({ venue_id: v1.id, event_id: ev!.id }, u.token);
    expect(r.status).toBe(400);
  });

  it('a suspended account → 403', async () => {
    const u = await newUser();
    await svc.from('profiles').update({ status: 'suspended' }).eq('id', u.id);
    const v = await newVenue();
    expect((await call({ venue_id: v.id }, u.token)).status).toBe(403);
  });

  it('awards CHECK_IN_REWARD once; a replay yields a recorded check-in with 0 coins', async () => {
    const u = await newUser();
    const v = await newVenue();
    expect(await coinBalance(u.id)).toBe(0);

    const first = await call({ venue_id: v.id, user_id: '00000000-0000-0000-0000-000000000000' }, u.token);
    expect(first.status).toBe(200);
    expect(first.body!.coins_awarded).toBe(10);
    const ci = first.body!.check_in as Record<string, unknown>;
    expect(ci.user_id).toBe(u.id); // NOT the spoofed id
    expect(ci.venue_name).toBe(v.name);
    expect(ci.verified).toBe(false);
    expect(ci.method).toBe('manual');
    expect(await coinBalance(u.id)).toBe(10);

    const replay = await call({ venue_id: v.id }, u.token);
    expect(replay.status).toBe(200);
    expect(replay.body!.coins_awarded).toBe(0);
    expect((replay.body!.check_in as Record<string, unknown>).id).toBeTruthy();
    expect(await coinBalance(u.id)).toBe(10); // unchanged

    const led = await ledgerRows(u.id);
    expect(led.filter((r) => r.reason === 'check_in')).toHaveLength(1);
    expect(Number(led[0].delta)).toBe(10);
    expect(led[0].ref_type).toBe('checkin');
    expect(led[0].ref_id).toBe(v.id);
    // two check_in rows exist (one rewarding, one not); only one has coins
    const { data: cis } = await svc.from('check_ins').select('coins_awarded').eq('user_id', u.id).eq('venue_id', v.id);
    expect(cis!.map((c) => c.coins_awarded).sort()).toEqual([0, 10]);
  });

  it('concurrent requests for the same venue award coins exactly once', async () => {
    const u = await newUser();
    const v = await newVenue();
    const results = await Promise.all([
      call({ venue_id: v.id }, u.token),
      call({ venue_id: v.id }, u.token),
      call({ venue_id: v.id }, u.token),
      call({ venue_id: v.id }, u.token),
    ]);
    const awarded = results.map((r) => r.body!.coins_awarded);
    expect(awarded.filter((a) => a === 10)).toHaveLength(1);
    expect(awarded.filter((a) => a === 0)).toHaveLength(3);
    expect(await coinBalance(u.id)).toBe(10);
    const led = await ledgerRows(u.id);
    expect(led.filter((r) => r.reason === 'check_in')).toHaveLength(1);
  });

  it('check-ins at different venues each award; balance == sum(delta)', async () => {
    const u = await newUser();
    const v1 = await newVenue();
    const v2 = await newVenue();
    const v3 = await newVenue();
    await Promise.all([
      call({ venue_id: v1.id }, u.token),
      call({ venue_id: v2.id }, u.token),
      call({ venue_id: v3.id }, u.token),
    ]);
    const led = await ledgerRows(u.id);
    const sum = led.reduce((s, r) => s + Number(r.delta), 0);
    expect(sum).toBe(30);
    expect(await coinBalance(u.id)).toBe(30);
  });

  it('RLS is intact: the caller still cannot write the ledger / balance / a check-in directly', async () => {
    const u = await newUser();
    const v = await newVenue();
    const userClient = createClient(URL, ANON, { auth: { persistSession: false } });
    await userClient.auth.signInWithPassword({ email: u.email, password: 'password123' });

    const l = await userClient.from('reward_ledger').insert({ user_id: u.id, delta: 9999, reason: 'promo', balance_after: 9999 });
    expect(l.error?.message ?? '').toMatch(/row-level security|permission/i);

    const b = await userClient.from('profiles').update({ coin_balance: 9999 }).eq('id', u.id).select();
    expect(b.error).toBeNull();
    expect(b.data ?? []).toHaveLength(0); // 0 rows — no self-update policy

    const c = await userClient.from('check_ins').insert({ user_id: u.id, venue_id: v.id });
    expect(c.error?.message ?? '').toMatch(/row-level security|permission/i);
  });
});
