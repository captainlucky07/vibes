/**
 * Auth domain. Step 3 wraps the Base44 auth surface 1:1 so no component imports
 * `base44.auth.*` directly. It does NOT change auth behaviour and does NOT start
 * the Supabase Auth migration (that is a later, flagged phase with a
 * "set your password" screen — Blueprint §9).
 */

/** The current user record (Base44 `auth.me()` shape, passed through). */
export interface CurrentUser {
  id: string;
  email?: string;
  role?: string;
  roles?: string[];
  full_name?: string;
  display_name?: string;
  city?: string;
  primary_role?: string;
  avatar_url?: string;
  [k: string]: unknown;
}

export interface RegisterInput { email: string; password: string }
export interface VerifyOtpInput { email: string; otpCode: string }
export interface ResetPasswordInput { resetToken: string; newPassword: string }
