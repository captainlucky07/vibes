import { describe, it, expect, afterEach } from 'vitest';

import * as posts from './supabase';
import * as venues from '../venues/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('posts provider — contract, security, no direct-import leak', () => {
  it('exposes the full Step 3 contract (same shape as base44.ts — posts + likes)', () => {
    expect(Object.keys(posts).sort()).toEqual(
      ['listPosts', 'createPost', 'updatePost', 'createLike', 'deleteLikes'].sort(),
    );
  });

  it('the posts service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/posts', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('author_id / like user_id are stamped from the session, never from the client payload', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/posts/supabase.ts'), 'utf8');
    expect(src).toMatch(/row\.author_id = await sessionUserId\(\)/);
    expect(src).toMatch(/const userId = await sessionUserId\(\)/);
    expect(src).not.toMatch(/data\.user_id\b/);
    expect(src).not.toMatch(/args\.userId\b(?!;? *\/\/)/); // args.userId is never used as the value
  });

  it('media_url ↔ media_path, and the provider never touches storage directly', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/posts/supabase.ts'), 'utf8');
    expect(src).toMatch(/media_url:\s*'media_path'/); // alias
    // path⇄URL translation is delegated to the storage provider; posts never
    // calls the storage HTTP surface itself
    expect(src).toMatch(/from '\.\.\/storage\/supabase'/);
    expect(src).not.toMatch(/\.storage\.from|createSignedUrl/);
  });

  it('no component / page imports the posts Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/posts/supabase`).not.toMatch(/services\/posts\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
      expect(src, `${f} must not call functions.invoke`).not.toMatch(/functions\.invoke/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_posts;
    delete process.env.VITE_BACKEND_posts;
    expect(backendFor('posts')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_posts = saved;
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

async function freshUser() {
  const email = `po_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  return { email, id: me.id as string };
}
async function grantModerator(userId: string) {
  const { createClient } = await import('@supabase/supabase-js');
  const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });
  await svc.from('user_roles').insert({ user_id: userId, role: 'moderator' });
}

describe.skipIf(!canRun)('posts provider against local Supabase', () => {
  it('createPost stamps author_id, maps type<->media_kind + media_url<->media_path + venue_name embed', async () => {
    const owner = await freshUser();
    const venue = await venues.createVenue({ name: `Sky ${rid()}`, city: 'JHB', type: 'club' });

    const p = await posts.createPost({
      user_id: '00000000-0000-0000-0000-000000000000', // ignored
      user_name: 'Kea M', user_avatar: 'https://cdn/a.png',
      type: 'photo', media_url: 'https://media.base44.com/x.jpg', caption: 'rooftop',
      venue_id: venue.id, venue_name: 'ignored',
    } as Record<string, unknown>);
    expect(p.user_id).toBe(owner.id);
    expect(p.user_name).toBe('Kea M');
    expect(p.type).toBe('photo');
    expect(p.media_url).toBe('https://media.base44.com/x.jpg'); // preserved verbatim
    expect(p.venue_name).toMatch(/^Sky /); // embedded from venues(name)
    expect(p.likes_count).toBe(0);

    const checkin = await posts.createPost({ type: 'checkin', caption: 'here' });
    expect(checkin.type).toBe('checkin'); // media_kind 'none' round-trips to 'checkin'
  });

  it('listPosts — active visible to anon; hidden hidden; filter + sort', async () => {
    const me = await freshUser();
    const pub = await posts.createPost({ caption: `pub ${rid()}`, status: 'active' });
    const hid = await posts.createPost({ caption: `hid ${rid()}`, status: 'hidden' });

    const mine = await posts.listPosts({ where: { user_id: me.id }, sort: '-created_date', limit: 50 });
    expect(mine.map((p) => p.id).sort()).toEqual([pub.id, hid.id].sort());

    await supaAuth.signOut();
    __resetSupabaseClient();
    const anon = await posts.listPosts({ where: { status: 'active' }, sort: '-created_date', limit: 200 });
    expect(anon.some((p) => p.id === pub.id)).toBe(true);
    expect(anon.some((p) => p.id === hid.id)).toBe(false); // RLS hides it
  });

  it('updatePost — author can edit / hide; a non-owner non-moderator cannot (IDOR)', async () => {
    await freshUser();
    const p = await posts.createPost({ caption: 'v1', status: 'active' });
    const up = await posts.updatePost(p.id, { caption: 'v2', status: 'hidden' });
    expect(up.caption).toBe('v2');
    expect(up.status).toBe('hidden');

    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    await expect(posts.updatePost(p.id, { caption: 'PWNED' })).rejects.toThrow(/not permitted/i);
  });

  it.skipIf(!SVC)('updatePost — a moderator CAN hide any post', async () => {
    await freshUser();
    const p = await posts.createPost({ caption: `m ${rid()}` });
    await supaAuth.signOut();
    const mod = await freshUser();
    await grantModerator(mod.id);
    __resetSupabaseClient();
    await supaAuth.loginWithEmailPassword(mod.email, 'password123');
    const up = await posts.updatePost(p.id, { status: 'removed' });
    expect(up.status).toBe('removed');
  });

  it.skipIf(!SVC)('media: media_path / author_avatar read back as public URLs; a Supabase URL writes back as a path', async () => {
    const me = await freshUser();
    const p = await posts.createPost({ caption: `mm ${rid()}`, type: 'photo' });
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC as string, { auth: { persistSession: false } });

    const path = `media/posts/${me.id}/x.png`;
    await svc.from('posts').update({ media_path: path, author_avatar: 'https://media.base44.com/a.png' }).eq('id', p.id);
    const [got] = await posts.listPosts({ where: { user_id: me.id }, limit: 10 });
    expect(got.media_url).toBe(`${URL}/storage/v1/object/public/${path}`);
    expect(got.user_avatar).toBe('https://media.base44.com/a.png'); // legacy URL untouched

    const up = await posts.updatePost(p.id, { media_url: `${URL}/storage/v1/object/public/uploads/${me.id}/n.png` });
    void up;
    const { data: row } = await svc.from('posts').select('media_path').eq('id', p.id).single();
    expect(row!.media_path).toBe(`uploads/${me.id}/n.png`);
  });

  it('likes — createLike stamps user_id, is idempotent; deleteLikes scoped to the session', async () => {
    const me = await freshUser();
    const p = await posts.createPost({ caption: `like ${rid()}` });

    const l1 = await posts.createLike({ userId: '00000000-0000-0000-0000-000000000000', postId: p.id });
    expect(l1.user_id).toBe(me.id);
    expect(l1.post_id).toBe(p.id);
    // repeat like → no error (PK (post_id,user_id))
    const l2 = await posts.createLike({ userId: me.id, postId: p.id });
    expect(l2.user_id).toBe(me.id);

    const likes = await getSupabase().from('likes').select('*').eq('post_id', p.id);
    expect((likes.data ?? []).length).toBe(1); // exactly one

    await posts.deleteLikes({ userId: me.id, postId: p.id });
    const after = await getSupabase().from('likes').select('*').eq('post_id', p.id);
    expect((after.data ?? []).length).toBe(0);
  });
});
