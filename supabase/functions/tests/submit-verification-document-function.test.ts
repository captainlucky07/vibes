/**
 * Phase 1 Step 14C — the `submitVerificationDocument` Edge Function, against the
 * real local edge runtime + Postgres + storage. Auto-skips unless `npx supabase
 * start` is up.
 *
 * The service-role key (`SUPABASE_SERVICE_ROLE_KEY` in the shell) is used ONLY by
 * the test to bootstrap a business + application + private object. It never
 * reaches the function via the request — callers send a real user access token
 * and the function derives the uploader from that token alone.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const ANON = process.env.SUPABASE_ANON_KEY as string;
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;

const fnUp = await fetch(`${URL}/functions/v1/submitVerificationDocument`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = fnUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 9);
const PNG_1x1 = Uint8Array.from(atob(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
), (c) => c.charCodeAt(0));

async function call(body: unknown, token?: string | null) {
  const res = await fetch(`${URL}/functions/v1/submitVerificationDocument`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) as Record<string, unknown> | null };
}

describe.skipIf(!canRun)('submitVerificationDocument Edge Function (local stack)', () => {
  let anon: SupabaseClient;
  let svc: SupabaseClient;

  async function newUser() {
    const email = `sv_${rid()}@vibes.test`;
    await anon.auth.signUp({ email, password: 'password123' });
    const { data } = await anon.auth.signInWithPassword({ email, password: 'password123' });
    return { token: data.session!.access_token, id: data.user!.id };
  }
  async function bootstrapApp(userId: string) {
    const { data: biz } = await svc.from('businesses')
      .insert({ legal_name: `Biz ${rid()}`, business_type: 'club' }).select('id').single();
    await svc.from('business_members').insert({ business_id: biz!.id, user_id: userId, role: 'business_owner' });
    const { data: app } = await svc.from('business_applications')
      .insert({ business_id: biz!.id, status: 'draft' }).select('id').single();
    return { businessId: biz!.id as string, appId: app!.id as string };
  }
  async function putObject(userId: string, name = `${rid()}.png`) {
    const path = `${userId}/${name}`;
    await svc.storage.from('verification').upload(path, PNG_1x1, { contentType: 'image/png', upsert: true });
    return path;
  }
  const goodBody = (appId: string, fileUri: string, extra: Record<string, unknown> = {}) => ({
    owner_id: '00000000-0000-0000-0000-0000000000ff', // spoof — must be ignored
    applicant_type: 'business',
    application_id: appId,
    document_type: 'business_registration',
    document_label: 'Company registration',
    file_uri: fileUri,
    file_name: 'reg.png',
    status: 'uploaded',
    ...extra,
  });

  beforeAll(() => {
    anon = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    svc = createClient(URL, SVC as string, { auth: { persistSession: false, autoRefreshToken: false } });
  });

  it('1 · unauthenticated / anon-only token → 401', async () => {
    expect((await call({}, null)).status).toBe(401);
    expect((await call({}, ANON)).status).toBe(401);
  });

  it('2 · malformed body → 400', async () => {
    const u = await newUser();
    expect((await call('nope', u.token)).status).toBe(400);
    expect((await call({}, u.token)).status).toBe(400);
  });

  it('5 · invalid applicant_type / non-uuid application_id → 400', async () => {
    const u = await newUser();
    const path = await putObject(u.id);
    expect((await call({ applicant_type: 'artist', application_id: crypto.randomUUID(), file_uri: path, document_type: 'x' }, u.token)).status).toBe(400);
    expect((await call({ applicant_type: 'business', application_id: 'not-a-uuid', file_uri: path, document_type: 'x' }, u.token)).status).toBe(400);
  });

  it('6 · unsafe storage path → 400', async () => {
    const u = await newUser();
    const r = await call({ applicant_type: 'business', application_id: crypto.randomUUID(), file_uri: `${u.id}/../secrets.pdf`, document_type: 'x' }, u.token);
    expect(r.status).toBe(400);
  });

  it('7 · storage path in another user\'s folder → 403', async () => {
    const u = await newUser();
    const other = crypto.randomUUID();
    const r = await call({ applicant_type: 'business', application_id: crypto.randomUUID(), file_uri: `${other}/x.png`, document_type: 'x' }, u.token);
    expect(r.status).toBe(403);
  });

  it('8 · storage object not uploaded yet → 404', async () => {
    const u = await newUser();
    const { appId } = await bootstrapApp(u.id);
    const r = await call(goodBody(appId, `${u.id}/${rid()}.png`), u.token); // never uploaded
    expect(r.status).toBe(404);
  });

  it('3 · application not found → 404', async () => {
    const u = await newUser();
    const path = await putObject(u.id);
    const r = await call(goodBody(crypto.randomUUID(), path), u.token);
    expect(r.status).toBe(404);
  });

  it('4 · application owned by another user → 403', async () => {
    const owner = await newUser();
    const { appId } = await bootstrapApp(owner.id);
    const stranger = await newUser();
    const path = await putObject(stranger.id);
    const r = await call(goodBody(appId, path), stranger.token);
    expect(r.status).toBe(403);
  });

  it('9 · invalid status supplied by caller → 400', async () => {
    const u = await newUser();
    const { appId } = await bootstrapApp(u.id);
    const path = await putObject(u.id);
    expect((await call(goodBody(appId, path, { status: 'reviewed' }), u.token)).status).toBe(400);
  });

  it('10 · a valid submission → 200, uploader forced to the caller, Base44-shaped, no secret leak', async () => {
    const u = await newUser();
    const { businessId, appId } = await bootstrapApp(u.id);
    const path = await putObject(u.id);
    const r = await call(goodBody(appId, path), u.token);

    expect(r.status).toBe(200);
    const doc = r.body!.document as Record<string, unknown>;
    // Base44 field names, not the Supabase column names
    expect(doc).toMatchObject({
      owner_id: u.id,                       // caller, not the spoofed owner_id
      applicant_type: 'business',
      application_id: appId,
      document_type: 'business_registration',
      file_uri: path,
      status: 'uploaded',
    });
    expect(doc).not.toHaveProperty('uploaded_by');
    expect(doc).not.toHaveProperty('storage_path');
    expect(doc).not.toHaveProperty('doc_type');
    expect(JSON.stringify(r.body)).not.toMatch(/service_role|SERVICE_ROLE|eyJhbGci/);

    // exactly one pending request for the business, tagged with the application
    const { data: reqs } = await svc.from('verification_requests').select('id, application_id, status')
      .eq('subject_type', 'business').eq('subject_id', businessId);
    expect(reqs).toHaveLength(1);
    expect(reqs![0]).toMatchObject({ application_id: appId, status: 'pending' });
  });

  it('11 · a second submission reuses the same open request (idempotent lifecycle)', async () => {
    const u = await newUser();
    const { businessId, appId } = await bootstrapApp(u.id);
    await call(goodBody(appId, await putObject(u.id)), u.token);
    const second = await call(goodBody(appId, await putObject(u.id), { document_type: 'proof_of_address' }), u.token);
    expect(second.status).toBe(200);

    const { data: reqs } = await svc.from('verification_requests').select('id')
      .eq('subject_type', 'business').eq('subject_id', businessId);
    expect(reqs).toHaveLength(1);
    const { data: docs } = await svc.from('verification_documents').select('id').eq('request_id', reqs![0].id);
    expect(docs).toHaveLength(2);
  });
});
