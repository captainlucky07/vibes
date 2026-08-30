/**
 * Profiles domain — the app-facing user record + the sanctioned self / admin
 * mutations. The Step 3 interface is the contract:
 *   updateMyProfile(patch)          self-edit  (server-whitelisted)
 *   adminSetUserStatus(id, status)  admin only
 *   deactivateMyAccount(reason)     self soft-deactivate
 *   listUsers(params)               admin directory
 *
 * The "current user" READ is owned by `services/auth.getCurrentUser` (it merges
 * the GoTrue user + this profile row + user_roles); this domain does not expose
 * a single-profile read.
 *
 * Protected columns — never client-writable, enforced by RLS (0017: profiles
 * UPDATE is `is_admin()` only) + the `guard_profiles` trigger (0015: status /
 * coin_balance / is_verified). The Supabase provider relies on those; it never
 * weakens them. A normal user's self-edit / self-deactivation runs server-side
 * in the `updateMyProfile` / `deactivateMyAccount` Edge Functions (Phase 1
 * Step 6b), which whitelist fields and write via the service role.
 */

/** Fields the application actually reads off the user/profile object. */
export interface Profile {
  id: string;
  email?: string;
  display_name?: string;
  full_name?: string;
  username?: string;
  phone?: string;
  date_of_birth?: string;
  city?: string;
  bio?: string;
  /** app reads `avatar_url`; the Supabase column is `avatar_path` (Step 5 compat) */
  avatar_url?: string;
  avatar_path?: string;
  music_tastes?: string[];
  nightlife_interests?: string[];
  budget_preference?: string;
  lat?: number;
  lng?: number;
  /** UI hint only — which dashboard opens. Grants nothing. */
  primary_role?: string;
  /** platform role — `'admin'` / `'moderator'` when present in user_roles */
  role?: string;
  roles?: string[];
  /** server-controlled */
  status?: string;
  coin_balance?: number;
  is_verified?: boolean;
  verification_type?: string;
  deactivation_reason?: string;
  /** Base44 emits `created_date`; Supabase column is `created_at` — both exposed */
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

export type UserStatus = 'active' | 'suspended' | 'banned' | 'deactivated' | string;

/** Whitelist a user IS allowed to self-edit — mirrors functions/updateMyProfile.js. */
export const SELF_EDITABLE_FIELDS = [
  'display_name', 'username', 'phone', 'date_of_birth', 'city', 'bio',
  'avatar_url', 'music_tastes', 'nightlife_interests', 'budget_preference',
  'lat', 'lng', 'primary_role',
] as const;

/** primary_role values the profiles CHECK constraint accepts. */
export const ALLOWED_PRIMARY_ROLE = ['user', 'business', 'dj', 'promoter', 'staff'] as const;

/** Columns that MUST NEVER be accepted from a client patch. */
export const PROTECTED_FIELDS = [
  'id', 'status', 'coin_balance', 'is_verified', 'verification_type',
  'deactivation_reason', 'role', 'roles', 'created_at', 'created_date',
  'updated_at', 'deleted_at',
] as const;
