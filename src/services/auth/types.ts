/**
 * Auth domain. The `base44.ts` impl wraps the Base44 auth surface 1:1; the
 * `supabase.ts` impl (Phase 1 Step 4) implements the same interface against
 * Supabase Auth / GoTrue. Provider is chosen by `VITE_BACKEND_auth`
 * (unset → Base44, which is production).
 */

/**
 * The current signed-in user.
 *
 * Base44: the `auth.me()` record (auth + profile merged by the platform).
 * Supabase: the GoTrue user merged with the app's `profiles` row (keyed on
 * `auth.uid()`) and platform roles from `user_roles` — assembled in
 * `supabase.ts` so the shape components already read stays the same
 * (`user.city`, `user.role`, `user.roles`, `user.primary_role`, …).
 */
export interface CurrentUser {
  id: string;
  email?: string;
  /** platform role — `'admin'` when present in `user_roles` (Supabase) */
  role?: string;
  /** all platform roles (Supabase: from `user_roles`) */
  roles?: string[];
  full_name?: string;
  display_name?: string;
  city?: string;
  primary_role?: string;
  avatar_url?: string;
  /** Supabase only: whether the email is confirmed (GoTrue `email_confirmed_at`) */
  email_confirmed?: boolean;
  [k: string]: unknown;
}

export interface RegisterInput { email: string; password: string }
export interface VerifyOtpInput { email: string; otpCode: string }
export interface ResetPasswordInput { resetToken: string; newPassword: string }

/** Provider-neutral auth lifecycle events (subset of GoTrue's). */
export type AuthChangeEvent =
  | 'SIGNED_IN'
  | 'SIGNED_OUT'
  | 'TOKEN_REFRESHED'
  | 'USER_UPDATED'
  | 'PASSWORD_RECOVERY'
  | 'INITIAL_SESSION';

/** Minimal session view passed to auth-change subscribers. */
export interface SessionInfo {
  userId?: string;
  email?: string;
  expiresAt?: number;
}

export type AuthChangeHandler = (event: AuthChangeEvent, session: SessionInfo | null) => void;

/** `onAuthStateChange` returns an unsubscribe function. */
export type Unsubscribe = () => void;
