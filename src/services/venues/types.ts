/**
 * Venue domain object.
 *
 * The runtime object components read is the Base44 `Venue` entity shape
 * (snake_case: `logo_url`, `cover_url`, `vibe_score`, `owner_id`, `created_date`,
 * …). The Supabase provider (`venues/supabase.ts`, Phase 1 Step 7) maps real
 * `public.venues` rows into this exact shape so no component changes:
 *   - column `logo_path`  → `logo_url`   (a URL until the storage migration)
 *   - column `cover_path` → `cover_url`
 *   - column `created_at` → `created_date`
 *   - ownership: Base44 had `venues.owner_id` (a user); Supabase models it as
 *     `venues.business_id` → `business_members` → user. `listVenues({ where:
 *     { owner_id } })` is translated to "venues of businesses this user owns".
 *
 * Protected / server-controlled columns — never client-writable, enforced by the
 * `guard_venues` trigger (0015: `verified`, `verification_type`, `featured`,
 * `subscription_tier`, `business_id`) + RLS `venues_update` (0017: owner or
 * admin). The provider relies on those and never weakens them; `createVenue`
 * goes through the `createVenue` Edge Function because `public.businesses` has no
 * client INSERT policy.
 */
export interface Venue {
  id: string;
  name: string;
  type?: string;
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  timezone?: string;
  description?: string;
  /** app reads `logo_url`; the column is `logo_path` */
  logo_url?: string;
  logo_path?: string;
  /** app reads `cover_url`; the column is `cover_path` */
  cover_url?: string;
  cover_path?: string;
  photos?: string[];
  music_genres?: string[];
  hours?: Record<string, unknown> | null;
  phone?: string;
  email?: string;
  social_links?: Record<string, unknown> | null;
  /** server-computed counter */
  vibe_score?: number;
  /** server-computed counter */
  follower_count?: number;
  /** server-controlled (guard_venues) */
  verified?: boolean;
  verification_type?: string;
  featured?: boolean;
  subscription_tier?: string;
  /** the owning business (Supabase); immutable (guard_venues) */
  business_id?: string;
  /** Base44 compat — the owning user; derived from business_members when known */
  owner_id?: string;
  /** Base44 emits `created_date`; Supabase column is `created_at` */
  created_date?: string;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
  [k: string]: unknown;
}

/** Enum `public.venue_type`. Unknown / missing → `club`. */
export const VENUE_TYPES = ['club', 'lounge', 'restaurant', 'bar'] as const;

/** `subscription_tier` CHECK values. */
export const VENUE_TIERS = ['free', 'pro', 'premium'] as const;

/**
 * Input keys the provider forwards to a direct `venues` UPDATE (after aliasing
 * `logo_url`/`cover_url`). `verified` / `verification_type` / `featured` /
 * `subscription_tier` are included on purpose — the admin tooling sets them and
 * the `guard_venues` trigger is what rejects a non-privileged writer. Everything
 * not listed (id, business_id, owner_id, counters, timestamps, `videos`,
 * `vibe_level`) is dropped before the write.
 */
export const VENUE_UPDATE_FIELDS = [
  'name', 'type', 'city', 'address', 'lat', 'lng', 'timezone', 'description',
  'logo_url', 'cover_url', 'photos', 'music_genres', 'hours', 'phone', 'email',
  'social_links', 'verified', 'verification_type', 'featured', 'subscription_tier',
] as const;

/** Descriptive fields a user may set when creating a venue (Edge Function whitelist). */
export const VENUE_CREATE_FIELDS = [
  'name', 'type', 'city', 'address', 'lat', 'lng', 'timezone', 'description',
  'logo_url', 'cover_url', 'photos', 'music_genres', 'hours', 'phone', 'email',
  'social_links',
] as const;
