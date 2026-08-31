import { describe, it, expect, afterEach } from 'vitest';

import * as comments from './supabase';
import * as posts from '../posts/supabase';
import * as supaAuth from '../auth/supabase';
import { backendFor } from '../_backend';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('comments provider — contract, security, no direct-import leak', () => {
  it('exposes the full Step 3 contract (same shape as base44.ts)', () => {
    expect(Object.keys(comments).sort()).toEqual(['listComments', 'createComment'].sort());
  });

  it('the comments service source contains no service-role key / DB URL', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['types.ts', 'base44.ts', 'supabase.ts', 'index.ts']) {
      const src = readFileSync(join(process.cwd(), 'src/services/comments', f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
  });

  it('author_id is stamped from the session; text<->body mapped; user_name derived from profiles_public', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/services/comments/supabase.ts'), 'utf8');
    expect(src).toMatch(/author_id:\s*await sessionUserId\(\)/);
    expect(src).not.toMatch(/data\.author_id\b/);
    expect(src).toMatch(/profiles_public!author_id\(display_name, avatar_path\)/);
  });

  it('no component / page imports the comments Supabase module or a raw supabase client', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      if (f.includes(join('src', 'services'))) continue;
      const src = readFileSync(f, 'utf8');
      expect(src, `${f} must not import services/comments/supabase`).not.toMatch(/services\/comments\/supabase/);
      expect(src, `${f} must not import @supabase/supabase-js`).not.toMatch(/@supabase\/supabase-js/);
    }
  });

  it('backend selector: base44 by default', () => {
    const saved = process.env.VITE_BACKEND_comments;
    delete process.env.VITE_BACKEND_comments;
    expect(backendFor('comments')).toBe('base44');
    if (saved) process.env.VITE_BACKEND_comments = saved;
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

async function freshUser(display?: string) {
  const email = `cm_${rid()}@vibes.test`;
  await supaAuth.register({ email, password: 'password123' });
  const me = await supaAuth.getCurrentUser();
  const name = display ?? `Commenter ${rid()}`;
  if (SVC) {
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(URL, SVC, { auth: { persistSession: false } });
    await svc.from('profiles').update({ display_name: name }).eq('id', me.id as string);
  }
  return { email, id: me.id as string, display: name };
}

describe.skipIf(!canRun)('comments provider against local Supabase', () => {
  it('createComment stamps author_id + maps text->body; another user reads user_name via profiles_public', async () => {
    const poster = await freshUser();
    const post = await posts.createPost({ caption: `c ${rid()}` });
    await supaAuth.signOut();
    __resetSupabaseClient();

    const commenter = await freshUser('Nomsa K');
    const c = await comments.createComment({
      post_id: post.id, text: 'love this',
      user_id: '00000000-0000-0000-0000-000000000000', // ignored
    } as Record<string, unknown>);
    expect(c.user_id).toBe(commenter.id);
    expect(c.text).toBe('love this');

    // a third user views the thread
    await supaAuth.signOut();
    __resetSupabaseClient();
    await freshUser();
    const list = await comments.listComments({ where: { post_id: post.id, status: 'active' }, sort: '-created_date', limit: 50 });
    expect(list).toHaveLength(1);
    expect(list[0].text).toBe('love this');
    expect(typeof list[0].user_name).toBe('string');
    expect((list[0].user_name as string).length).toBeGreaterThan(0);
    if (SVC) expect(list[0].user_name).toBe('Nomsa K');
    void poster;
  });

  it('a removed comment is invisible to a stranger, visible to its author', async () => {
    await freshUser();
    const post = await posts.createPost({ caption: `c ${rid()}` });
    await supaAuth.signOut();
    __resetSupabaseClient();

    const author = await freshUser();
    const c = await comments.createComment({ post_id: post.id, text: 'to be removed' });

    if (SVC) {
      const { createClient } = await import('@supabase/supabase-js');
      const svc = createClient(URL, SVC, { auth: { persistSession: false } });
      await svc.from('comments').update({ status: 'removed' }).eq('id', c.id);

      const mine = await comments.listComments({ where: { post_id: post.id }, limit: 50 });
      expect(mine.some((x) => x.id === c.id)).toBe(true); // author sees own removed comment

      await supaAuth.signOut();
      __resetSupabaseClient();
      await freshUser();
      const theirs = await comments.listComments({ where: { post_id: post.id }, limit: 50 });
      expect(theirs.some((x) => x.id === c.id)).toBe(false);
    }
    void author;
  });
});
