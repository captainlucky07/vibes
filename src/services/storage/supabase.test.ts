import { describe, it, expect, afterEach } from 'vitest';

import * as storage from './supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('storage provider — contract, security, translation', () => {
  it('exposes uploadFile / uploadPrivateFile matching the base44 module', async () => {
    expect(typeof storage.uploadFile).toBe('function');
    expect(typeof storage.uploadPrivateFile).toBe('function');
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const b = readFileSync(join(process.cwd(), 'src/services/storage/base44.ts'), 'utf8');
    expect(b).toMatch(/\buploadFile\b/);
    expect(b).toMatch(/\buploadPrivateFile\b/);
  });

  it('the storage service source contains no service-role key / DB URL / secret', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/storage', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('no component / page imports the storage Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/storage/supabase`).not.toMatch(/services\/storage\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
      expect(src, `${f} must not call storage.from`).not.toMatch(/\.storage\.from\(/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_storage;
    delete process.env.VITE_BACKEND_storage;
    expect(backendFor('storage')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_storage = saved;
  });

  it('toPublicUrl: path → public URL; http(s) passes through; empty → undefined', () => {
    expect(storage.toPublicUrl('media/venues/abc/xyz.jpg'))
      .toBe('http://127.0.0.1:54321/storage/v1/object/public/media/venues/abc/xyz.jpg');
    expect(storage.toPublicUrl('uploads/uid-1/file.png'))
      .toBe('http://127.0.0.1:54321/storage/v1/object/public/uploads/uid-1/file.png');
    // legacy Base44 CDN URL — unchanged
    expect(storage.toPublicUrl('https://media.base44.com/images/public/x.png'))
      .toBe('https://media.base44.com/images/public/x.png');
    // arbitrary external URL — unchanged
    expect(storage.toPublicUrl('https://example.org/a.jpg')).toBe('https://example.org/a.jpg');
    expect(storage.toPublicUrl('')).toBeUndefined();
    expect(storage.toPublicUrl(null)).toBeUndefined();
    expect(storage.toPublicUrl(undefined)).toBeUndefined();
  });

  it('toStoragePath: Supabase public URL → bucket/path; other URLs + bare paths unchanged', () => {
    expect(storage.toStoragePath(
      'http://127.0.0.1:54321/storage/v1/object/public/uploads/uid-1/file.png',
    )).toBe('uploads/uid-1/file.png');
    // staging/prod host — still reduced to the path (portable)
    expect(storage.toStoragePath(
      'https://proj.supabase.co/storage/v1/object/public/media/venues/abc/x.jpg?t=1',
    )).toBe('media/venues/abc/x.jpg');
    // legacy Base44 CDN URL — unchanged
    expect(storage.toStoragePath('https://media.base44.com/images/public/x.png'))
      .toBe('https://media.base44.com/images/public/x.png');
    // already a bare path — unchanged
    expect(storage.toStoragePath('uploads/uid-1/file.png')).toBe('uploads/uid-1/file.png');
    expect(storage.toStoragePath('')).toBe('');
    expect(storage.toStoragePath(null)).toBeNull();
  });

  it('the list helpers preserve order and length', () => {
    const stored = ['media/venues/a/1.jpg', 'https://media.base44.com/y.png', 'uploads/u/2.png'];
    const urls = storage.toPublicUrlList(stored);
    expect(urls).toHaveLength(3);
    expect(urls![0]).toContain('/object/public/media/venues/a/1.jpg');
    expect(urls![1]).toBe('https://media.base44.com/y.png');

    const paths = storage.toStoragePathList([
      'http://127.0.0.1:54321/storage/v1/object/public/media/venues/a/1.jpg',
      'https://media.base44.com/y.png',
    ]) as string[];
    expect(paths).toEqual(['media/venues/a/1.jpg', 'https://media.base44.com/y.png']);
  });

  it('the provider never references the private bucket for a public upload', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/storage/supabase.ts'), 'utf8');
    // uploadFile targets `uploads`; uploadPrivateFile targets `verification`.
    expect(src).toMatch(/UPLOADS_BUCKET[\s\S]*upload\(/);
    expect(src).not.toMatch(/from\(MEDIA_BUCKET\)\s*\.\s*upload/); // browser never writes `media`
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` (auto-skips)                       */
/* ========================================================================== */

const URL = process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/storage/v1/bucket`, { signal: AbortSignal.timeout(2500) })
  .then((r) => r.status === 200 || r.status === 400 || r.status === 401).catch(() => false);
const rid = () => Math.random().toString(36).slice(2, 10);

const PNG_1x1 = Uint8Array.from(atob(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
), (c) => c.charCodeAt(0));

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
  __resetSupabaseClient();
});

async function freshUser() {
  const email = `st_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}

describe.skipIf(!stackUp)('storage provider against local Supabase', () => {
  it('uploadFile lands under the caller uid folder and round-trips through toPublicUrl', async () => {
    const me = await freshUser();
    const file = new File([PNG_1x1], 'avatar.png', { type: 'image/png' });
    const res = await storage.uploadFile(file);

    expect(res.path).toMatch(new RegExp(`^uploads/${me.id}/[0-9a-f-]+\\.png$`));
    expect(res.file_url).toContain('/storage/v1/object/public/uploads/');
    // the object is publicly readable
    const got = await fetch(res.file_url);
    expect(got.status).toBe(200);
    // provider read mapping is the inverse
    expect(storage.toStoragePath(res.file_url)).toBe(res.path);
    expect(storage.toPublicUrl(res.path)).toBe(res.file_url);
  });

  it('a signed-in user cannot upload into another user\'s uid folder (RLS)', async () => {
    await freshUser();
    const sb = getSupabase();
    const bogus = '00000000-0000-0000-0000-0000000000ff';
    const { error } = await sb.storage.from('uploads').upload(`${bogus}/x.png`, PNG_1x1, { contentType: 'image/png' });
    expect(error).toBeTruthy();
  });

  it('anonymous upload is rejected', async () => {
    __resetSupabaseClient();
    const sb = getSupabase();
    const { error } = await sb.storage.from('uploads').upload(`anon/${rid()}.png`, PNG_1x1, { contentType: 'image/png' });
    expect(error).toBeTruthy();
  });

  it('a disallowed MIME type is rejected', async () => {
    const me = await freshUser();
    const bad = new File([new TextEncoder().encode('#!/bin/sh')], 'x.png', { type: 'text/plain' });
    await expect(storage.uploadFile(bad)).rejects.toThrow();
    void me;
  });

  it('an object over the bucket size limit is rejected', async () => {
    await freshUser();
    const big = new File([new Uint8Array(27 * 1024 * 1024)], 'big.png', { type: 'image/png' });
    await expect(storage.uploadFile(big)).rejects.toThrow();
  });

  it('a path-traversal object name is rejected', async () => {
    const me = await freshUser();
    const sb = getSupabase();
    const { error } = await sb.storage.from('uploads').upload(`${me.id}/../secret.png`, PNG_1x1, { contentType: 'image/png' });
    expect(error).toBeTruthy();
  });

  it('uploadPrivateFile lands in the PRIVATE verification bucket and is not publicly fetchable', async () => {
    const me = await freshUser();
    const doc = new File([PNG_1x1], 'id.png', { type: 'image/png' });
    const res = await storage.uploadPrivateFile(doc);
    expect(res.path).toMatch(new RegExp(`^${me.id}/[0-9a-f-]+\\.png$`));

    const publicUrl = `${URL}/storage/v1/object/public/verification/${res.path}`;
    const got = await fetch(publicUrl);
    expect(got.status).not.toBe(200); // private — no public read

    // a stranger cannot read it directly either
    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    const strangerDl = await getSupabase().storage.from('verification').download(res.path);
    expect(strangerDl.error).toBeTruthy();
  });
});
