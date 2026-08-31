/**
 * Professional-profile domain: Artist, PromoterProfile, StaffProfile. The
 * blueprint groups these ("professional roles derived from owning a profile
 * row" — §4), so they share one service.
 *
 * The runtime shape components read is the historical Base44 entity (snake_case:
 * `stage_name`, `photo_url`, `verified`, `created_date`, …). The Supabase
 * provider (`artists/supabase.ts`, Phase 1 Step 9) maps real `public.artists` /
 * `public.promoter_profiles` / `public.staff_profiles` rows back into this exact
 * shape so no component changes:
 *   - column `photo_path`  → `photo_url`      column `cover_path` → `cover_url`
 *   - column `created_at`  → `created_date`
 *   - `verified` — NOT a column; the provider derives it from
 *     `verification_status === 'verified'` (Base44 kept both; Supabase keeps one).
 *   - `venue_name` (staff) — not a column; the provider embeds `venues(name)`.
 *
 * Server-controlled: `verification_status` (guard_pro_verification 0015 — a
 * non-privileged writer may only move `none|rejected → pending`; an admin /
 * service role may set any value). `staff_profiles.association_status` +
 * `approved_by` + `approved_at` (guard_staff_assoc 0015) — set by the
 * `respondStaffAssociation` Edge Function (venue's business owner / admin), NOT
 * by the staff member. A staff member may only request (`association_status →
 * pending`) or clear (`→ none`).
 *
 * KNOWN SCHEMA GAPS (Step 9 audit — carried as compatibility mappings, no schema
 * change):
 *   - `Artist.verification_type` — no `public.artists` column. Dropped on write;
 *     absent on read. Nothing in the UI writes or reads it for artists.
 *   - `PromoterProfile.photo_url` — no `public.promoter_profiles` column.
 *     Dropped on write; absent on read. PromoterDashboard shows a photo
 *     uploader whose value will not persist under Supabase — see
 *     docs/ARCHITECTURE.md and the Step 9 report. Decision pending.
 *   - `Artist.account_status` — folded into `verification_status` ('suspended').
 *   - staff association approval also sets `verification_status='verified'` —
 *     the existing (Base44) coupling is preserved deliberately; see
 *     `supabase/functions/respondStaffAssociation/index.ts`.
 */
export interface Artist {
  id: string;
  user_id?: string;
  stage_name?: string;
  real_name?: string;
  bio?: string;
  genres?: string[];
  /** app reads `photo_url`; the column is `photo_path` (a URL until storage migrates) */
  photo_url?: string;
  photo_path?: string;
  /** app reads `cover_url`; the column is `cover_path` */
  cover_url?: string;
  cover_path?: string;
  social_links?: Record<string, unknown> | null;
  sample_links?: string[];
  /** derived on read from `verification_status === 'verified'` (no column) */
  verified?: boolean;
  verification_status?: string;
  admin_feedback?: string;
  follower_count?: number;
  city?: string;
  /** Base44 emits `created_date`; the column is `created_at` */
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

export interface PromoterProfile {
  id: string;
  user_id?: string;
  organization_name?: string;
  bio?: string;
  contact_email?: string;
  contact_phone?: string;
  city?: string;
  website?: string;
  social_links?: Record<string, unknown> | null;
  /** derived on read from `verification_status === 'verified'` (no column) */
  verified?: boolean;
  verification_status?: string;
  admin_feedback?: string;
  /** no `public.promoter_profiles` column — see the schema-gap note above */
  photo_url?: string;
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

export interface StaffProfile {
  id: string;
  user_id?: string;
  full_name?: string;
  bio?: string;
  experience_years?: number;
  specialties?: string[];
  city?: string;
  /** app reads `photo_url`; the column is `photo_path` */
  photo_url?: string;
  photo_path?: string;
  venue_id?: string;
  /** denormalised — provider embeds `venues(name)` */
  venue_name?: string;
  association_status?: string;
  approved_by?: string;
  approved_at?: string;
  /** derived on read from `verification_status === 'verified'` (no column) */
  verified?: boolean;
  verification_status?: string;
  admin_feedback?: string;
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

export type RespondStaffAssociationAction = 'approve' | 'reject';

/** `public.verification_status`. Base44's set is a subset (no under_review / more_info). */
export const VERIFICATION_STATUSES = [
  'none', 'pending', 'under_review', 'more_info', 'verified', 'rejected', 'suspended',
] as const;

/** `public.staff_assoc_status`. Base44 uses the same four values. */
export const STAFF_ASSOCIATION_STATUSES = ['none', 'pending', 'approved', 'rejected'] as const;

/**
 * Input keys the provider forwards to a `public.artists` INSERT / UPDATE (after
 * aliasing `photo_url`→`photo_path`, `cover_url`→`cover_path`).
 * `verification_status` is forwarded on purpose — the owner may request
 * (`→ pending`), an admin may set any value; `guard_pro_verification` rejects an
 * illegal non-privileged transition. Dropped: `id`, `verified`,
 * `verification_type`, `account_status`, `follower_count`, `created_*`,
 * `updated_*`, `user_id` (INSERT only, must equal the caller).
 */
export const ARTIST_WRITE_FIELDS = [
  'stage_name', 'real_name', 'bio', 'city', 'genres', 'photo_url', 'cover_url',
  'social_links', 'sample_links', 'verification_status', 'admin_feedback',
] as const;

/** `public.promoter_profiles` writable keys. `photo_url` has no column (gap). */
export const PROMOTER_WRITE_FIELDS = [
  'organization_name', 'bio', 'city', 'contact_email', 'contact_phone',
  'website', 'social_links', 'verification_status', 'admin_feedback',
] as const;

/**
 * `public.staff_profiles` writable keys for a direct (non-privileged) update.
 * `association_status` is forwarded so a staff member can request (`→ pending`)
 * or clear (`→ none`); `guard_staff_assoc` rejects anything else from a
 * non-privileged writer. `venue_name` / `approved_by` / `approved_at` are never
 * written directly (embed / Edge Function only).
 */
export const STAFF_WRITE_FIELDS = [
  'full_name', 'bio', 'city', 'experience_years', 'specialties', 'photo_url',
  'venue_id', 'association_status', 'verification_status', 'admin_feedback',
] as const;
