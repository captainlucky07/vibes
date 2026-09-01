/**
 * Paid promotion domain (Phase 1 Step 18):
 *   - `Campaign`          — a business's ad-spend order (`public.campaigns`)
 *   - `PromotionProduct`  — the paid-campaign catalog (`public.promotion_products`)
 *   - `Promotion`         — legacy venue-authored public offer, read-only on
 *                           `VenueProfile` "Offers". No Supabase authoring path
 *                           exists; a real offers feature is deferred to Phase 2.
 *
 * Campaign mapping (Base44 → Supabase column):
 *   business_user_id  → resolved to campaigns.business_id via `business_members`
 *                       (the established ownership bridge); never trusted from the client
 *   budget            → budget_zar
 *   product_code      → product_id  (lookup on `promotion_products.code`)
 *   venue_name / event_name / product_name → derived from embeds on read; DROPPED on write
 *   post_id / music_preferences → DROPPED (no column, proven zero reads/writes)
 * campaign_type / objective / status map 1:1 (status → the `campaign_status` enum).
 */
export interface Campaign {
  id: string;
  business_user_id?: string;
  venue_id?: string;
  venue_name?: string;
  event_id?: string;
  event_name?: string;
  campaign_type?: string;
  objective?: string;
  budget?: number;
  price_zar?: number;
  start_date?: string;
  end_date?: string;
  target_location?: string;
  target_audience?: string;
  age_target?: string;
  product_code?: string;
  product_name?: string;
  status?: string;
  admin_feedback?: string;
  created_date?: string;
  [k: string]: unknown;
}

export interface PromotionProduct {
  id: string;
  code?: string;
  name?: string;
  description?: string;
  price_zar?: number;
  billing_period?: string;
  features?: string[];
  limits?: string;
  status?: string;
  sort_order?: number;
  created_date?: string;
  [k: string]: unknown;
}

/** Legacy venue offer — read-only. Deferred to Phase 2 (no Supabase table). */
export interface Promotion {
  id: string;
  venue_id?: string;
  venue_name?: string;
  title?: string;
  description?: string;
  image_url?: string;
  valid_until?: string;
  status?: string;
  created_date?: string;
  [k: string]: unknown;
}

/** `public.campaign_status` (0002) — byte-identical to the Base44 `Campaign.status` enum. */
export const CAMPAIGN_STATUSES = [
  'draft', 'pending_payment', 'active', 'paused', 'completed', 'rejected',
] as const;
/** Statuses a member (not admin) may set on `createCampaign`. */
export const CAMPAIGN_CREATE_STATUSES = ['draft', 'pending_payment'] as const;

/** `public.catalog_status` (0002). */
export const PRODUCT_STATUSES = ['active', 'archived'] as const;

/**
 * Fields a client may write on a campaign. `business_user_id` / `business_id` /
 * `venue_name` / `event_name` / `product_name` / `post_id` / `music_preferences`
 * / `id` are deliberately absent — resolved, derived, or dropped by the provider.
 */
export const CAMPAIGN_WRITE_FIELDS = [
  'venue_id', 'event_id', 'campaign_type', 'objective', 'budget', 'price_zar',
  'start_date', 'end_date', 'target_location', 'target_audience', 'age_target',
  'product_code', 'status', 'admin_feedback',
] as const;

/** Columns an admin may write on a `promotion_products` row (`code` is the natural key). */
export const PRODUCT_WRITE_FIELDS = [
  'name', 'description', 'price_zar', 'billing_period', 'features',
  'limits', 'status', 'sort_order',
] as const;
