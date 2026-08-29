/**
 * Paid promotion: `Campaign` (a business's promo run), `PromotionProduct`
 * (the catalog), and legacy `Promotion` (venue-level, read on VenueProfile).
 * Step 3: Base44 pass-through. NOTE: this is the discovery-promotion surface,
 * not payments/tickets (later phases).
 */
export interface Campaign {
  id: string;
  business_user_id?: string;
  venue_id?: string;
  event_id?: string;
  status?: string;
  admin_feedback?: string;
  created_date?: string;
  [k: string]: unknown;
}

export interface PromotionProduct {
  id: string;
  code?: string;
  name?: string;
  price_zar?: number;
  status?: string;
  sort_order?: number;
  [k: string]: unknown;
}

export interface Promotion {
  id: string;
  venue_id?: string;
  status?: string;
  created_date?: string;
  [k: string]: unknown;
}
