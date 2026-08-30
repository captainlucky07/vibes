import { createAxiosClient } from '@base44/sdk/dist/utils/axios-client';
import { base44 } from '../_base44';
import { appParams } from '@/lib/app-params';
import type {
  CurrentUser, RegisterInput, VerifyOtpInput, ResetPasswordInput,
  AuthChangeHandler, Unsubscribe, SessionInfo,
} from './types';

/** Current authenticated user, or throws if unauthenticated (Base44 semantics). */
export async function getCurrentUser(): Promise<CurrentUser> {
  return (await base44.auth.me()) as unknown as CurrentUser;
}

/** Clear the session. With `redirectUrl`, the SDK also redirects there. */
export async function signOut(redirectUrl?: string): Promise<unknown> {
  return redirectUrl ? base44.auth.logout(redirectUrl) : base44.auth.logout();
}

export function redirectToLogin(returnUrl: string): void {
  base44.auth.redirectToLogin(returnUrl);
}

export async function register(input: RegisterInput): Promise<unknown> {
  return base44.auth.register(input);
}

export async function verifyOtp(input: VerifyOtpInput): Promise<{ access_token?: string } & Record<string, unknown>> {
  return base44.auth.verifyOtp(input);
}

export function setToken(token: string): void {
  base44.auth.setToken(token);
}

export async function resendOtp(email: string): Promise<unknown> {
  return base44.auth.resendOtp(email);
}

export function loginWithProvider(provider: string, returnTo: string): void {
  base44.auth.loginWithProvider(provider, returnTo);
}

export async function loginWithEmailPassword(email: string, password: string): Promise<unknown> {
  return base44.auth.loginViaEmailPassword(email, password);
}

export async function resetPassword(input: ResetPasswordInput): Promise<unknown> {
  return base44.auth.resetPassword(input);
}

export async function requestPasswordReset(
  email: string,
  _opts?: { redirectPath?: string },
): Promise<unknown> {
  return base44.auth.resetPasswordRequest(email);
}

/**
 * Base44 has no auth-state-change stream — the SDK exposes only an imperative
 * `auth.me()`. AuthContext drives its own explicit checks, so this is a no-op
 * that returns a real unsubscribe. (Behaviour under Base44 is unchanged.)
 */
export function onAuthStateChange(_handler: AuthChangeHandler): Unsubscribe {
  return () => {};
}

/** Base44 exposes no session object; the migration screen that needs this is
 *  Supabase-only, so under Base44 there is simply no session to report. */
export async function getSession(): Promise<SessionInfo | null> {
  return null;
}

/** Recovery-session handling is Supabase-only (the migration cutover). Base44's
 *  reset flow goes through `resetPassword({ resetToken })` unchanged. */
export async function establishRecoverySession(): Promise<SessionInfo | null> {
  return null;
}

/**
 * Base44 platform bootstrap: the app's public settings + auth-required / not-
 * registered signal. Platform-specific; kept here so `AuthContext` doesn't reach
 * into the SDK internals itself.
 */
export async function fetchAppPublicSettings(): Promise<unknown> {
  const client = createAxiosClient({
    baseURL: `/api/apps/public`,
    headers: { 'X-App-Id': appParams.appId },
    token: appParams.token,
    interceptResponses: true,
  });
  return client.get(`/prod/public-settings/by-id/${appParams.appId}`);
}
