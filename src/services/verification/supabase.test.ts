import { describe, it, expect, afterEach } from 'vitest';

// window shim for the auth impl this test drives
const ORIGIN = 'http://localhost:5173';
let lastHref = '';
(globalThis as unknown as { window: unknown }).window = {
  location: {
    get origin() { return ORIGIN; },
    get href() { return lastHref; },
    set href(v: string) { lastHref = v; },
  },
};

import verificationDefault, { toDoc, listVerificationDocuments, createVerificationDocument, viewVerificationDoc } from './supabase';
import * as businesses from '../businesses/supabase';
import * as storage from '../storage/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('verification provider — contract, security, no direct-import leak', () => {
  it('the default export is exactly the Step 3 contract, matching the base44 module', async () => {
    expect(Object.keys(verificationDefault).sort()).toEqual(
      ['createVerificationDocument', 'listVerificationDocuments', 'viewVerificationDoc'].sort(),
    );
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const b = readFileSync(join(process.cwd(), 'src/services/verification/base44.ts'), 'utf8');
    for (const fn of Object.keys(verificationDefault)) {
      expect(b, `base44.ts must also export ${fn}`).toMatch(new RegExp(`\\b${fn}\\b`));
    }
  });

  it('the verification service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/verification', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('createVerificationDocument goes through the Edge Function — never a client documents INSERT', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/verification/supabase.ts'), 'utf8');
    expect(src).toMatch(/\.functions\s*\.invoke/);
    expect(src).toMatch(/'submitVerificationDocument'/);
    expect(src).not.toMatch(/from\(\s*'verification_documents'\s*\)\.insert/);
  });

  it('no component / page imports the verification Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/verification/supabase`).not.toMatch(/services\/verification\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_verification;
    delete process.env.VITE_BACKEND_verification;
    expect(backendFor('verification')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_verification = saved;
  });

  it('toDoc maps a document row + request embed to the Base44-facing shape', () => {
    const d = toDoc({
      id: 'doc-1', uploaded_by: 'u-1', doc_type: 'id_copy', doc_label: 'ID', file_name: 'id.pdf',
      storage_path: 'u-1/abc.pdf', status: 'uploaded', notes: null,
      uploaded_at: '2026-01-01T00:00:00Z', created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-03T00:00:00Z',
      verification_requests: { subject_type: 'business', subject_id: 'biz-1', application_id: 'app-1' },
    });
    expect(d).toMatchObject({
      id: 'doc-1', owner_id: 'u-1', applicant_type: 'business', application_id: 'app-1',
      document_type: 'id_copy', document_label: 'ID', file_uri: 'u-1/abc.pdf', file_name: 'id.pdf',
      status: 'uploaded', created_date: '2026-01-02T00:00:00Z', updated_date: '2026-01-03T00:00:00Z',
    });
    // file_uri is the private path, never a URL
    expect(d.file_uri).not.toMatch(/^https?:/);
  });

  it('createVerificationDocument refuses a non-"uploaded" status before any network call', async () => {
    await expect(createVerificationDocument({ status: 'reviewed', file_uri: 'x/y.pdf' }))
      .rejects.toThrow(/uploaded/i);
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` + Edge Runtime (auto-skips)       */
/* ========================================================================== */

const SB_URL = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const fnUp = await fetch(`${SB_URL}/functions/v1/submitVerificationDocument`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = fnUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 10);
const PNG_1x1 = Uint8Array.from(atob(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
), (c) => c.charCodeAt(0));

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
  __resetSupabaseClient();
});

function svc() {
  const { createClient } = require('@supabase/supabase-js');
  return createClient(SB_URL, SVC as string, { auth: { persistSession: false } });
}
async function freshUser() {
  const email = `vf_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}
async function grantAdmin(userId: string) {
  const { error } = await svc().from('user_roles').insert({ user_id: userId, role: 'admin' });
  if (error) throw error;
}
/** a user + their bootstrapped business application + one uploaded private file */
async function userWithApp() {
  const me = await freshUser();
  const app = await businesses.createBusinessApplication({
    business_name: `Biz ${rid()}`, business_type: 'club', status: 'draft',
  });
  const file = new File([PNG_1x1], 'reg.png', { type: 'image/png' });
  const { file_uri: fileUri } = await storage.uploadPrivateFile(file);
  return { me, appId: app.id as string, fileUri };
}

describe.skipIf(!canRun)('verification provider against local Supabase', () => {
  it('create: the uploader is the caller (not the payload); fields map; file_uri stays a private path; application_id round-trips', async () => {
    const { me, appId, fileUri } = await userWithApp();

    const doc = await createVerificationDocument({
      owner_id: '00000000-0000-0000-0000-0000000000ff', // spoof — ignored
      applicant_type: 'business',
      application_id: appId,
      document_type: 'business_registration',
      document_label: 'Company registration',
      file_uri: fileUri,
      file_name: 'reg.png',
      status: 'uploaded',
      uploaded_at: new Date().toISOString(),
    });

    expect(doc.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(doc.owner_id).toBe(me.id);                 // caller, not the spoof
    expect(doc.applicant_type).toBe('business');
    expect(doc.application_id).toBe(appId);            // 0019 link → round-trips
    expect(doc.document_type).toBe('business_registration');
    expect(doc.document_label).toBe('Company registration');
    expect(doc.file_uri).toBe(fileUri);
    expect(doc.file_uri).not.toMatch(/^https?:/);      // never a public URL
    expect(doc.status).toBe('uploaded');

    // a real request row was created for the business, tagged with the application
    const s = svc();
    const { data: appRow } = await s.from('business_applications').select('business_id').eq('id', appId).single();
    const { data: reqs } = await s.from('verification_requests').select('id, application_id, status')
      .eq('subject_type', 'business').eq('subject_id', appRow.business_id);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ application_id: appId, status: 'pending' });
  });

  it('create: a second document reuses the one open request', async () => {
    const { appId, fileUri } = await userWithApp();
    const first = await createVerificationDocument({
      applicant_type: 'business', application_id: appId, document_type: 'a', file_uri: fileUri, file_name: 'a.png',
    });
    const second = await createVerificationDocument({
      applicant_type: 'business', application_id: appId, document_type: 'b',
      file_uri: (await storage.uploadPrivateFile(new File([PNG_1x1], 'b.png', { type: 'image/png' }))).file_uri,
      file_name: 'b.png',
    });
    expect(second.application_id).toBe(appId);

    const s = svc();
    const { data: appRow } = await s.from('business_applications').select('business_id').eq('id', appId).single();
    const { data: reqs } = await s.from('verification_requests').select('id')
      .eq('subject_type', 'business').eq('subject_id', appRow.business_id);
    expect(reqs).toHaveLength(1);
    // both documents hang off it
    const { data: docs } = await s.from('verification_documents').select('id').eq('request_id', reqs[0].id);
    expect(docs.map((d: { id: string }) => d.id).sort()).toEqual([first.id, second.id].sort());
  });

  it('list: owner filter maps to uploaded_by; -created_date sorts by created_at; limit applies', async () => {
    const { me, appId, fileUri } = await userWithApp();
    await createVerificationDocument({ applicant_type: 'business', application_id: appId, document_type: 'x', file_uri: fileUri, file_name: 'x.png' });

    const mine = await listVerificationDocuments({ where: { owner_id: me.id }, sort: '-created_date', limit: 10 });
    expect(mine.length).toBeGreaterThanOrEqual(1);
    expect(mine.every((d) => d.owner_id === me.id)).toBe(true);
    expect(mine[0].created_date).toBeTruthy();

    // a different signed-in user sees none of them (RLS: select is uploaded_by = auth.uid())
    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    const theirs = await listVerificationDocuments({ where: { owner_id: me.id }, limit: 10 });
    expect(theirs).toHaveLength(0);
  });

  it('list: an admin can filter by applicant_type through the request', async () => {
    const { appId, fileUri } = await userWithApp();
    const created = await createVerificationDocument({ applicant_type: 'business', application_id: appId, document_type: 'y', file_uri: fileUri, file_name: 'y.png' });
    await supaAuth.signOut();
    __resetSupabaseClient();

    const admin = await freshUser();
    await grantAdmin(admin.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(admin.email, 'password123');

    const all = await listVerificationDocuments({ where: { applicant_type: 'business' }, sort: '-created_date', limit: 200 });
    // every row the filter returned really is a business request (not an over-broad match)
    expect(all.every((d) => d.applicant_type === 'business')).toBe(true);
    // the admin sees this business's document via the applicant_type filter, and it
    // round-trips: subject_type -> applicant_type, request.application_id -> application_id
    const mine = all.filter((d) => d.id === created.id);
    expect(mine).toHaveLength(1);
    expect(mine[0].applicant_type).toBe('business');
    expect(mine[0].application_id).toBe(appId);
  });

  it('create: rejected when the caller is not a member of the application\'s business', async () => {
    const stranger = await userWithApp(); // has its own app
    const foreignAppId = stranger.appId;
    await supaAuth.signOut();
    __resetSupabaseClient();

    await freshUser(); // a different user
    const { file_uri: myUri } = await storage.uploadPrivateFile(new File([PNG_1x1], 'z.png', { type: 'image/png' }));
    await expect(createVerificationDocument({
      applicant_type: 'business', application_id: foreignAppId, document_type: 'z', file_uri: myUri, file_name: 'z.png',
    })).rejects.toThrow(/not a member/i);
  });

  it('create: rejected when there is no session', async () => {
    await supaAuth.signOut();
    __resetSupabaseClient();
    await expect(createVerificationDocument({
      applicant_type: 'business', application_id: '11111111-1111-4111-8111-111111111111',
      document_type: 'x', file_uri: 'x/y.png',
    })).rejects.toThrow(/unauthorized/i);
  });

  it('viewVerificationDoc: an admin gets a signed URL for a freshly created document', async () => {
    const { appId, fileUri } = await userWithApp();
    const doc = await createVerificationDocument({
      applicant_type: 'business', application_id: appId, document_type: 'id_copy', file_uri: fileUri, file_name: 'id.png',
    });
    await supaAuth.signOut();
    __resetSupabaseClient();

    const admin = await freshUser();
    await grantAdmin(admin.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(admin.email, 'password123');

    const res = await viewVerificationDoc(doc.id);
    expect(res.signed_url).toMatch(/^https?:\/\/.+\/storage\/v1\/object\/sign\/verification\//);
  });
});
