import { describe, it, expect, afterEach } from 'vitest';

// --- minimal browser globals the auth impl touches (origin, href setter) ------
const ORIGIN = 'http://localhost:5173';
let lastHref = '';
(globalThis as unknown as { window: unknown }).window = {
  location: {
    get origin() { return ORIGIN; },
    get href() { return lastHref; },
    set href(v: string) { lastHref = v; },
  },
};

import { safeRedirectUrl } from './supabase';
import * as supaAuth from './supabase';
import { __resetSupabaseClient, getSupabase } from '../_supabase';

/* ========================================================================== */
/*  pure — always run                                                          */
/* ========================================================================== */

describe('safeRedirectUrl (OAuth / recovery redirect allow-list)', () => {
  const o = 'http://localhost:5173';
  it('keeps a simple same-origin path', () => {
    expect(safeRedirectUrl('/profile', o)).toBe('http://localhost:5173/profile');
  });
  it('defaults empty / missing to origin root', () => {
    expect(safeRedirectUrl(undefined, o)).toBe('http://localhost:5173/');
    expect(safeRedirectUrl('', o)).toBe('http://localhost:5173/');
  });
  it('rejects a cross-origin absolute URL', () => {
    expect(safeRedirectUrl('https://evil.com/x', o)).toBe('http://localhost:5173/');
  });
  it('rejects protocol-relative / backslash open-redirect tricks', () => {
    expect(safeRedirectUrl('//evil.com', o)).toBe('http://localhost:5173/');
    expect(safeRedirectUrl('/\\evil.com', o)).toBe('http://localhost:5173/');
    expect(safeRedirectUrl('/.//evil.com', o)).toBe('http://localhost:5173/');
  });
  it('strips app-bootstrap params that could poison the session', () => {
    const out = safeRedirectUrl('/login?returnTo=%2F&access_token=x&app_id=y&keep=1', o);
    expect(out).toContain('keep=1');
    expect(out).not.toContain('access_token');
    expect(out).not.toContain('app_id');
  });
});

describe('no server secret is reachable from client auth code', () => {
  it('the built bundle / auth source contains no service-role key or DB URL', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const SECRET = /SERVICE_ROLE_KEY|service_role|SUPABASE_DB_URL|DATABASE_URL|JWT_SECRET/;
    for (const f of ['src/services/_supabase.ts', 'src/services/auth/supabase.ts',
      'src/services/auth/base44.ts', 'src/services/auth/index.ts', 'src/lib/AuthContext.jsx',
      'src/pages/SetNewPassword.jsx', 'src/pages/ResetPassword.jsx']) {
      const src = readFileSync(join(process.cwd(), f), 'utf8');
      expect(src, `${f} must not reference a server secret`).not.toMatch(SECRET);
    }
    // the migration tooling must never be imported by anything under src/
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);
    for (const f of walk(join(process.cwd(), 'src'))) {
      if (!/\.(ts|tsx|js|jsx)$/.test(f)) continue;
      expect(readFileSync(f, 'utf8'), `${f} must not import the migration tooling`)
        .not.toMatch(/scripts\/migration/);
    }
  });
});

/* ========================================================================== */
/*  integration — needs `npx supabase start` (auto-skips otherwise)            */
/* ========================================================================== */

// Evaluated at module load (before `describe.skipIf`) so the integration block
// is included only when the local stack is actually reachable.
const GOTRUE = `${process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321'}/auth/v1/health`;
const stackUp = await fetch(GOTRUE, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok)
  .catch(() => false);

afterEach(async () => {
  try { await getSupabase().auth.signOut(); } catch { /* ignore */ }
});

const rid = () => Math.random().toString(36).slice(2, 10);

describe.skipIf(!stackUp)('Supabase Auth against local GoTrue', () => {
  it('register creates a user and handle_new_user creates the profile', async () => {
    const email = `t_${rid()}@vibes.test`;
    await supaAuth.register({ email, password: 'password123' });

    const me = await supaAuth.getCurrentUser();
    expect(me.email).toBe(email);
    expect(typeof me.id).toBe('string');

    // handle_new_user (migration 0004) inserted a profiles row for this auth user
    const sb = getSupabase();
    const { data: profile } = await sb.from('profiles').select('id, display_name').eq('id', me.id).single();
    expect(profile?.id).toBe(me.id);
    expect(me.primary_role).toBe('user'); // default UI hint from the profile
    expect(me.roles).toEqual([]);         // no platform roles
  });

  it('email/password sign-in + sign-out + getCurrentUser', async () => {
    const email = `t_${rid()}@vibes.test`;
    await supaAuth.register({ email, password: 'password123' });
    await supaAuth.signOut();
    await expect(supaAuth.getCurrentUser()).rejects.toThrow();

    await supaAuth.loginWithEmailPassword(email, 'password123');
    const me = await supaAuth.getCurrentUser();
    expect(me.email).toBe(email);

    await supaAuth.signOut();
    await expect(supaAuth.getCurrentUser()).rejects.toThrow(/not authenticated/i);
  });

  it('session is live within the client after sign-in (restoration primitive)', async () => {
    const email = `t_${rid()}@vibes.test`;
    await supaAuth.register({ email, password: 'password123' });
    const { data: { session } } = await getSupabase().auth.getSession();
    expect(session?.user?.email).toBe(email);
    expect(typeof session?.access_token).toBe('string');
  });

  it('onAuthStateChange fires on sign-in and sign-out', async () => {
    const email = `t_${rid()}@vibes.test`;
    const events: string[] = [];
    const unsub = supaAuth.onAuthStateChange((e) => events.push(e));

    await supaAuth.register({ email, password: 'password123' });
    await supaAuth.signOut();
    await new Promise((r) => setTimeout(r, 200));
    unsub();

    expect(events).toContain('SIGNED_IN');
    expect(events).toContain('SIGNED_OUT');
  });

  it('an auth.users row backs every registered user (FK from profiles)', async () => {
    // profiles.id REFERENCES auth.users(id) ON DELETE CASCADE — a profiles row
    // for this id can only exist if the auth.users row does. Direct check too
    // when a service key is available.
    const email = `t_${rid()}@vibes.test`;
    await supaAuth.register({ email, password: 'password123' });
    const me = await supaAuth.getCurrentUser();
    const { data: profile } = await getSupabase().from('profiles').select('id').eq('id', me.id).single();
    expect(profile?.id).toBe(me.id);

    const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (svcKey) {
      const { createClient } = await import('@supabase/supabase-js');
      const svc = createClient(process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321', svcKey);
      const { data } = await svc.auth.admin.getUserById(me.id);
      expect(data.user?.id).toBe(me.id);
      expect(data.user?.email).toBe(email);
    }
  });

  it('requestPasswordReset is accepted by GoTrue', async () => {
    const email = `t_${rid()}@vibes.test`;
    await supaAuth.register({ email, password: 'password123' });
    await supaAuth.signOut();
    await expect(supaAuth.requestPasswordReset(email)).resolves.not.toThrow();
  });

  it('resetPassword sets a new usable password on a recovery session', async () => {
    // The migration flow: a user with a (recovery / soon: unusable) session
    // completes "set your new password". Here we stand in for the recovery
    // session with a normal sign-in session, then verify the new password works.
    const email = `t_${rid()}@vibes.test`;
    await supaAuth.register({ email, password: 'password123' });
    await supaAuth.resetPassword({ resetToken: 'recovery', newPassword: 'newpass456' });
    await supaAuth.signOut();

    await expect(supaAuth.loginWithEmailPassword(email, 'password123')).rejects.toThrow();
    await supaAuth.loginWithEmailPassword(email, 'newpass456');
    expect((await supaAuth.getCurrentUser()).email).toBe(email);
  });

  it('RLS: an authenticated client cannot read another profile or write user_roles', async () => {
    const emailA = `t_${rid()}@vibes.test`;
    await supaAuth.register({ email: emailA, password: 'password123' });
    const meA = await supaAuth.getCurrentUser();
    await supaAuth.signOut();

    const emailB = `t_${rid()}@vibes.test`;
    await supaAuth.register({ email: emailB, password: 'password123' });

    // B cannot see A's profile row (profiles_select: id = auth.uid() or is_admin)
    const { data: other } = await getSupabase().from('profiles').select('*').eq('id', meA.id);
    expect(other ?? []).toHaveLength(0);

    // B cannot grant itself a platform role (user_roles has no client INSERT policy)
    const meB = await supaAuth.getCurrentUser();
    const { error } = await getSupabase().from('user_roles').insert({ user_id: meB.id, role: 'admin' });
    expect(error).toBeTruthy();
    const after = await supaAuth.getCurrentUser();
    expect(after.roles).toEqual([]);
  });

  it('getCurrentUser merges user_roles into role/roles', async () => {
    const email = `t_${rid()}@vibes.test`;
    await supaAuth.register({ email, password: 'password123' });
    const me = await supaAuth.getCurrentUser();

    // grant admin out-of-band via the service role (RLS blocks the client)
    const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!svcKey) return; // optional — skip the role-merge assertion without a service key
    __resetSupabaseClient();
    const { createClient } = await import('@supabase/supabase-js');
    const svc = createClient(process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:54321', svcKey);
    await svc.from('user_roles').insert({ user_id: me.id, role: 'admin' });

    await supaAuth.loginWithEmailPassword(email, 'password123');
    const me2 = await supaAuth.getCurrentUser();
    expect(me2.roles).toContain('admin');
    expect(me2.role).toBe('admin');
  });
});
