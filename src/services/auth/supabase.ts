/**
 * Supabase Auth (GoTrue) implementation of the auth service interface
 * (Blueprint §6). Selected only when `VITE_BACKEND_auth=supabase` — production
 * keeps the flag unset and stays on Base44.
 *
 * This step does NOT migrate users or passwords. The "set your new password"
 * cutover screen and the bulk user import land in a later step; the pieces here
 * are what that flow will build on:
 *   - `requestPasswordReset` → GoTrue `resetPasswordForEmail`
 *   - `resetPassword` → establish the recovery session, then `updateUser({ password })`
 *   - `handle_new_user` (migration 0004) creates the `profiles` row on sign-up
 */
import { getSupabase } from '../_supabase';
import { toPublicUrl } from '../storage/supabase';
import type {
  CurrentUser, RegisterInput, VerifyOtpInput, ResetPasswordInput,
  AuthChangeHandler, AuthChangeEvent, Unsubscribe, SessionInfo,
} from './types';

/* -------------------------------------------------------------------------- */
/*  redirect safety — mirror src/lib/authReturnTo.js (same-origin, one slash)  */
/* -------------------------------------------------------------------------- */

const BOOTSTRAP_PARAMS = [
  'access_token', 'clear_access_token', 'app_id', 'app_base_url',
  'functions_version', 'from_url',
];

/**
 * Resolve an untrusted `returnTo` to a safe same-origin absolute URL, else
 * `origin + '/'`. Same rules as `src/lib/authReturnTo.js` (exactly one leading
 * slash, no `//` or `\`, bootstrap params stripped) so the Supabase OAuth /
 * recovery redirect can't become an open redirect or poison the session.
 * `origin` is a parameter for testability; defaults to the current page origin.
 */
export function safeRedirectUrl(
  returnTo: string | undefined,
  origin: string = window.location.origin,
): string {
  if (!returnTo) return `${origin}/`;
  try {
    const url = new URL(returnTo, origin);
    if (url.origin !== origin) return `${origin}/`;
    for (const p of BOOTSTRAP_PARAMS) url.searchParams.delete(p);
    const path = url.pathname + url.search;
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return `${origin}/`;
    return `${origin}${path}`;
  } catch {
    return `${origin}/`;
  }
}

/* -------------------------------------------------------------------------- */
/*  current user = GoTrue user  ⨝  profiles row  ⨝  user_roles                 */
/* -------------------------------------------------------------------------- */

/**
 * The signed-in user in the shape components already expect from Base44's
 * `auth.me()`. Throws when there is no session (matches Base44 semantics — the
 * consumers, `useCurrentUser` and `AuthContext.checkUserAuth`, both catch).
 */
export async function getCurrentUser(): Promise<CurrentUser> {
  const sb = getSupabase();
  const { data: { user }, error } = await sb.auth.getUser();
  if (error || !user) {
    // Plain error, NO `status` — an anonymous visitor is the normal state, not an
    // expired session. AuthContext escalates `error.status === 401/403` to
    // `auth_required` + a hard redirect; a session that simply doesn't exist
    // must not trigger that (the app is public, login optional).
    throw new Error('Not authenticated');
  }

  // Own profile row (RLS: profiles_select allows id = auth.uid()). May not exist
  // yet in the split-second before the handle_new_user trigger commits — tolerate.
  const [{ data: profile }, { data: roleRows }] = await Promise.all([
    sb.from('profiles').select('*').eq('id', user.id).maybeSingle(),
    sb.from('user_roles').select('role').eq('user_id', user.id),
  ]);

  const roles = (roleRows ?? []).map((r: { role: string }) => r.role);
  const p = (profile ?? {}) as Record<string, unknown>;

  return {
    ...p,
    id: user.id,
    email: user.email,
    email_confirmed: Boolean(user.email_confirmed_at),
    roles,
    role: roles.includes('admin') ? 'admin' : roles.includes('moderator') ? 'moderator' : undefined,
    // primary_role is a UI hint carried on the profile; leave it as stored.
    primary_role: (p.primary_role as string | undefined) ?? 'user',
    // Components read `user.avatar_url`; the profiles column is `avatar_path` (a
    // Storage path since Step 13). Resolve to a public URL — a legacy Base44 CDN
    // URL passes through unchanged.
    avatar_url: toPublicUrl(p.avatar_path) ?? toPublicUrl(p.avatar_url),
  } as CurrentUser;
}

/* -------------------------------------------------------------------------- */
/*  sign in / out                                                             */
/* -------------------------------------------------------------------------- */

/** Email + password sign-in (`auth.signInWithPassword`). */
export async function loginWithEmailPassword(email: string, password: string): Promise<unknown> {
  const { data, error } = await getSupabase().auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

/**
 * Google OAuth (`auth.signInWithOAuth`). Full-page redirect to Google, then back
 * to `returnTo` (validated same-origin). `detectSessionInUrl` on the client
 * consumes the tokens on return.
 */
export function loginWithProvider(provider: string, returnTo: string): void {
  const redirectTo = safeRedirectUrl(returnTo);
  void getSupabase().auth.signInWithOAuth({
    provider: provider as 'google',
    options: { redirectTo },
  });
}

/** Clear the session; optionally redirect afterwards (Base44 `logout(url)` parity). */
export async function signOut(redirectUrl?: string): Promise<unknown> {
  const { error } = await getSupabase().auth.signOut();
  if (redirectUrl) window.location.href = redirectUrl;
  if (error) throw error;
  return null;
}

/** Base44 redirects to a hosted login; here the app's own /login page is it. */
export function redirectToLogin(returnUrl: string): void {
  const safe = safeRedirectUrl(returnUrl);
  const path = safe.slice(window.location.origin.length) || '/';
  // Never bounce /login -> /login?returnTo=/login (would nest on every reload).
  if (path === '/' || path.startsWith('/login')) {
    window.location.href = '/login';
    return;
  }
  window.location.href = `/login?returnTo=${encodeURIComponent(path)}`;
}

/* -------------------------------------------------------------------------- */
/*  sign up + email verification                                              */
/* -------------------------------------------------------------------------- */

/** `auth.signUp`. With email confirmations on, a confirmation email is sent. */
export async function register(input: RegisterInput): Promise<unknown> {
  const { data, error } = await getSupabase().auth.signUp({
    email: input.email,
    password: input.password,
  });
  if (error) throw error;
  return data;
}

/** Confirm a sign-up with the 6-digit email code (`auth.verifyOtp` type 'signup'). */
export async function verifyOtp(
  input: VerifyOtpInput,
): Promise<{ access_token?: string } & Record<string, unknown>> {
  const { data, error } = await getSupabase().auth.verifyOtp({
    email: input.email,
    token: input.otpCode,
    type: 'signup',
  });
  if (error) throw error;
  return { access_token: data.session?.access_token, session: data.session, user: data.user };
}

/** GoTrue manages the session after verifyOtp / signInWithPassword — nothing to do. */
export function setToken(_token: string): void {
  // no-op: the Supabase client persists and refreshes the session itself.
}

/** Resend the sign-up confirmation email (`auth.resend` type 'signup'). */
export async function resendOtp(email: string): Promise<unknown> {
  const { data, error } = await getSupabase().auth.resend({ type: 'signup', email });
  if (error) throw error;
  return data;
}

/* -------------------------------------------------------------------------- */
/*  password reset                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Send a recovery email (`auth.resetPasswordForEmail`). Defaults to
 * `/reset-password`; the migration cutover passes `{ redirectPath:
 * '/set-new-password' }` so the link lands on the "set your new password"
 * screen. `redirectPath` is a single same-origin path — validated here.
 */
export async function requestPasswordReset(
  email: string,
  opts?: { redirectPath?: string },
): Promise<unknown> {
  const path = opts?.redirectPath && /^\/[A-Za-z0-9/_-]*$/.test(opts.redirectPath)
    ? opts.redirectPath
    : '/reset-password';
  const redirectTo = `${window.location.origin}${path}`;
  const { data, error } = await getSupabase().auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw error;
  return data;
}

/**
 * Turn a recovery link into a live session. The client runs `flowType: 'pkce'`
 * (so OAuth is code-flow), which means it does NOT auto-consume the implicit
 * `#access_token=…&type=recovery` fragment that GoTrue's email links use — we do
 * it here. Also handles the `?token_hash=…&type=recovery` variant. Idempotent;
 * scrubs the tokens from the URL. Returns the session, or null if there's
 * nothing to establish.
 *
 * Called on mount by the "set your new password" screen so the form knows a
 * recovery session is ready before the user submits.
 */
export async function establishRecoverySession(): Promise<SessionInfo | null> {
  const sb = getSupabase();

  const current = await getSession();
  if (current) return current;

  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const accessToken = hash.get('access_token');
  const refreshToken = hash.get('refresh_token');
  const tokenHash = url.searchParams.get('token_hash') ?? url.searchParams.get('token');
  const isRecovery = hash.get('type') === 'recovery' || url.searchParams.get('type') === 'recovery';

  try {
    if (accessToken && refreshToken) {
      const { error } = await sb.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
      if (error) throw error;
    } else if (tokenHash && isRecovery) {
      const { error } = await sb.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
      if (error) throw error;
    } else {
      return null;
    }
  } finally {
    // never leave tokens sitting in the address bar / history
    if ((url.hash || tokenHash) && typeof window.history?.replaceState === 'function') {
      window.history.replaceState({}, document.title, url.pathname + (isRecovery ? '' : url.search));
    }
  }
  return getSession();
}

/**
 * Set a new password on an established recovery / auth session. If no session
 * exists yet, try to establish one from the URL first (`token_hash` legacy
 * path). Then `updateUser`. No old password is ever involved.
 *
 * This is the mechanism the "set your new password" migration screen calls —
 * a migrated user has no usable password until they complete it.
 */
export async function resetPassword(input: ResetPasswordInput): Promise<unknown> {
  const sb = getSupabase();
  const { resetToken, newPassword } = input;

  let session = await getSession();
  if (!session) session = await establishRecoverySession();
  if (!session && resetToken && resetToken !== 'recovery') {
    const { error: vErr } = await sb.auth.verifyOtp({ token_hash: resetToken, type: 'recovery' });
    if (vErr) throw vErr;
  }

  const { data, error } = await sb.auth.updateUser({ password: newPassword });
  if (error) throw error;
  return data;
}

/* -------------------------------------------------------------------------- */
/*  session events + platform bootstrap                                       */
/* -------------------------------------------------------------------------- */

/**
 * The current session as a {@link SessionInfo}, or null. Local read (no
 * network) — after `detectSessionInUrl` has consumed a recovery / OAuth link
 * this already reflects it, so a page can check "is a recovery session live?"
 * without waiting for an event.
 */
export async function getSession(): Promise<SessionInfo | null> {
  const { data: { session } } = await getSupabase().auth.getSession();
  return session
    ? { userId: session.user?.id, email: session.user?.email, expiresAt: session.expires_at }
    : null;
}

/**
 * Subscribe to auth lifecycle events; returns an unsubscribe function.
 *
 * The handler is dispatched on a fresh task (`setTimeout(…, 0)`): supabase-js
 * serialises auth operations, so a handler that itself calls `getUser()` /
 * `getSession()` (AuthContext does, via `checkUserAuth`) would otherwise risk
 * deadlocking the client from inside its own callback.
 */
export function onAuthStateChange(handler: AuthChangeHandler): Unsubscribe {
  const { data } = getSupabase().auth.onAuthStateChange((event, session) => {
    const info = session
      ? { userId: session.user?.id, email: session.user?.email, expiresAt: session.expires_at }
      : null;
    setTimeout(() => handler(event as AuthChangeEvent, info), 0);
  });
  return () => data.subscription.unsubscribe();
}

/**
 * Base44's app-public-settings probe has no Supabase equivalent — the app is
 * "public, login optional". Return a benign shape so `AuthContext` proceeds to
 * the auth check without treating it as an error.
 */
export async function fetchAppPublicSettings(): Promise<unknown> {
  return { id: 'vibes', public_settings: {} };
}
