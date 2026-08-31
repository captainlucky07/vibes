/**
 * Phase 1 Step 13 — the `viewVerificationDoc` Edge Function, against the real
 * local edge runtime + Postgres + storage. Auto-skips unless `npx supabase
 * start` is up.
 *
 * A service-role key (`SUPABASE_SERVICE_ROLE_KEY` in the shell) is used ONLY by
 * the test to seed a document row + a private object. It never reaches the
 * function via the request — callers authenticate with a real user access token
 * and the function derives admin status from that token alone.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const ANON = process.env.SUPABASE_ANON_KEY as string;
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;

const fnUp = await fetch(`${URL}/functions/v1/viewVerificationDoc`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = fnUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 9);
const PNG_1x1 = Uint8Array.from(atob(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
), (c) => c.charCodeAt(0));

async function call(body: unknown, token?: string | null) {
  const res = await fetch(`${URL}/functions/v1/viewVerificationDoc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) as Record<string, unknown> | null };
}

describe.skipIf(!canRun)('viewVerificationDoc Edge Function (local stack)', () => {
  let anon: SupabaseClient;
  let svc: SupabaseClient;
  let docId = '';
  let storagePath = '';

  async function newUser(role?: 'admin') {
    const email = `vd_${rid()}@vibes.test`;
    await anon.auth.signUp({ email, password: 'password123' });
    const { data } = await anon.auth.signInWithPassword({ email, password: 'password123' });
    const id = data.user!.id;
    if (role === 'admin') await svc.from('user_roles').insert({ user_id: id, role: 'admin' });
    return { token: data.session!.access_token, id };
  }

  beforeAll(async () => {
    anon = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    svc = createClient(URL, SVC as string, { auth: { persistSession: false, autoRefreshToken: false } });

    // a private object + a business + verification_request + verification_document
    const uploader = crypto.randomUUID();
    storagePath = `${uploader}/${rid()}.png`;
    await svc.storage.from('verification').upload(storagePath, PNG_1x1, { contentType: 'image/png', upsert: true });

    const { data: biz } = await svc.from('businesses').insert({ legal_name: `Biz ${rid()}`, business_type: 'club' }).select('id').single();
    const { data: req } = await svc.from('verification_requests')
      .insert({ subject_type: 'business', subject_id: biz!.id, status: 'pending' }).select('id').single();
    // uploaded_by must reference a profiles row — use a fresh signed-up user
    const u = await newUser();
    const { data: doc } = await svc.from('verification_documents').insert({
      request_id: req!.id, uploaded_by: u.id, storage_path: storagePath, doc_type: 'id_copy', file_name: 'id.png',
    }).select('id').single();
    docId = doc!.id as string;
  });

  it('unauthenticated → 401; anon-only token → 401', async () => {
    expect((await call({ document_id: docId }, null)).status).toBe(401);
    expect((await call({ document_id: docId }, ANON)).status).toBe(401);
  });

  it('an authenticated NON-admin → 403', async () => {
    const u = await newUser();
    const r = await call({ document_id: docId }, u.token);
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).not.toMatch(/service_role|eyJ/); // no secret / token leaked
  });

  it('bad payload → 400; missing document → 404', async () => {
    const admin = await newUser('admin');
    expect((await call('nope', admin.token)).status).toBe(400);
    expect((await call({}, admin.token)).status).toBe(400);
    expect((await call({ document_id: crypto.randomUUID() }, admin.token)).status).toBe(404);
  });

  it('an admin → 200 with a short-lived signed URL that actually resolves', async () => {
    const admin = await newUser('admin');
    const r = await call({ document_id: docId }, admin.token);
    expect(r.status).toBe(200);
    const url = String(r.body!.signed_url ?? '');
    expect(url).toContain('/storage/v1/object/sign/verification/');
    // TTL — Supabase encodes it in the JWT `exp`; assert ~300s
    const token = (/[?&]token=([^&]+)/.exec(url)?.[1]) ?? '';
    const payload = JSON.parse(atob(token.split('.')[1]));
    expect(payload.exp - payload.iat).toBeGreaterThanOrEqual(280);
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(360);
    // it resolves to the bytes (local edge runtime signs with its internal
    // `kong:8000` origin — rewrite to the host-reachable API URL)
    const reachable = url.replace(/^https?:\/\/[^/]+/, URL);
    const got = await fetch(reachable);
    expect(got.status).toBe(200);
    // the response never contains the service-role key or raw non-object bytes echoed back
    expect(JSON.stringify(r.body)).not.toMatch(/service_role/);
    expect(r.body!.document).toBeTruthy();
  });

  it('a non-admin still cannot read the private object directly (no signed URL path)', async () => {
    const u = await newUser();
    const sb = createClient(URL, ANON, { auth: { persistSession: false } });
    await sb.auth.setSession({ access_token: u.token, refresh_token: 'x' }).catch(() => {});
    const dl = await sb.storage.from('verification').download(storagePath);
    expect(dl.error).toBeTruthy();
  });
});
