/**
 * Business onboarding — the app-facing `BusinessApplication` shape (Base44
 * `BusinessApplication` field names). The Supabase provider (`businesses/supabase.ts`,
 * Phase 1 Step 14B) maps `public.business_applications` (+ the embedded
 * `businesses` identity and the linked `venues.city`) into this exact shape so
 * no component changes:
 *   - `business_applications.id`        → `id`   (the Base44 UUID is preserved)
 *   - `business_applications.status`    → `status`   (`public.app_status` == the Base44 enum)
 *   - `business_applications.created_at`→ `created_date`
 *   - `businesses.legal_name`           → `business_name`
 *   - `businesses.business_type`        → `business_type`
 *   - `businesses.logo_path`            → `logo_url`  (via the Step 13 storage boundary)
 *   - `businesses.contact_email`        → `owner_email`  (the owner's login email is
 *                                          in `auth.users` and not joinable client-side)
 *   - linked `venues.city`              → `city`  (undefined until a venue is linked)
 *   - `business_applications.reviewer_id` → suppressed (no consumer)
 *
 * Dropped Base44-only / write-only fields (no live consumer — Step 14B / D2):
 *   `address`, `website`, `social_links`, `representative_name`, `license_number`,
 *   `category`, `cover_url`, `photos`, `owner_name`, `representative_id`.
 *   (`cover_url` / `photos` are separately persisted on the venue at submit.)
 *
 * Ownership: a `BusinessApplication` belongs to a `public.businesses` row; the
 * caller is a `business_members` `business_owner` of it. `createBusinessApplication`
 * bootstraps `businesses` + the owner membership + the application atomically via
 * the `createBusinessApplication` Edge Function (`public.businesses` has no client
 * INSERT policy).
 */
export interface BusinessApplication {
  id: string;
  owner_id?: string;
  owner_name?: string;
  owner_email?: string;
  business_name?: string;
  business_type?: string;
  status?: string;
  venue_id?: string;
  city?: string;
  logo_url?: string;
  admin_feedback?: string;
  submitted_at?: string;
  reviewed_at?: string;
  liquor_license?: boolean;
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

/** `public.app_status` — the Base44 `BusinessApplication.status` enum, 1:1. */
export const APP_STATUSES = [
  'draft', 'submitted', 'under_review', 'more_info', 'approved', 'rejected', 'suspended',
] as const;

/**
 * Incoming keys the provider routes to a `public.business_applications` write
 * (after mapping `reviewed_by` → `reviewer_id`). Everything else on the payload
 * is treated as a `businesses` field or dropped.
 */
export const APPLICATION_WRITE_FIELDS = [
  'status', 'admin_feedback', 'submitted_at', 'reviewed_at', 'reviewed_by',
  'venue_id', 'liquor_license',
] as const;

/**
 * Incoming keys the provider routes to a `public.businesses` write (after
 * `business_name` → `legal_name`, `logo_url` → `logo_path`).
 */
export const BUSINESS_WRITE_FIELDS = [
  'business_name', 'business_type', 'trading_name', 'registration_number',
  'vat_number', 'contact_email', 'contact_phone', 'description', 'logo_url',
] as const;
