/**
 * Subscription plans (catalog) + a business's subscription. Phase 1 Step 17:
 * the Base44 `SubscriptionPlan` / `BusinessSubscription` shape the React
 * components speak, mapped by `subscriptions/supabase.ts` onto
 * `public.subscription_plans` / `public.business_subscriptions` (migration 0011).
 *
 * BusinessSubscription mapping (Base44 → Supabase):
 *   business_user_id  → resolved to business_subscriptions.business_id via
 *                       `business_members` (the established ownership bridge);
 *                       never trusted from the client
 *   plan_code         → derived from the `subscription_plans(code)` embed
 *   plan_name         → derived from the `subscription_plans(name)` embed
 *   venue_id / venue_name → DROPPED (no column, no consumer)
 * plan_id / status / requested_at / started_at / renews_at / billing_history are 1:1.
 */
export interface SubscriptionPlan {
  id: string;
  code?: string;
  name?: string;
  description?: string;
  price_zar?: number;
  billing_period?: string;
  features?: string[];
  max_events?: number;
  featured_slots?: number;
  analytics_access?: boolean;
  priority_support?: boolean;
  status?: string;
  sort_order?: number;
  created_date?: string;
  [k: string]: unknown;
}

export interface BusinessSubscription {
  id: string;
  business_user_id?: string;
  plan_id?: string;
  plan_code?: string;
  plan_name?: string;
  status?: string;
  started_at?: string;
  renews_at?: string;
  requested_at?: string;
  billing_history?: unknown[];
  created_date?: string;
  [k: string]: unknown;
}

/** `public.catalog_status` (0002). */
export const PLAN_STATUSES = ['active', 'archived'] as const;

/** `public.sub_status` (0002). Base44 has the first five; `past_due` is Supabase-only. */
export const SUB_STATUSES = [
  'active', 'requested', 'trialing', 'past_due', 'cancelled', 'expired',
] as const;

/** Columns an admin may write on a `subscription_plans` row. */
export const PLAN_WRITE_FIELDS = [
  'name', 'description', 'price_zar', 'billing_period', 'features',
  'max_events', 'featured_slots', 'analytics_access', 'priority_support',
  'status', 'sort_order',
] as const;

/** Fields a client may set on `createBusinessSubscription` (business_user_id is resolved, not set). */
export const SUB_CREATE_FIELDS = ['plan_id', 'requested_at'] as const;

/** Fields a client may change on `updateBusinessSubscription`. */
export const SUB_UPDATE_FIELDS = [
  'plan_id', 'status', 'requested_at', 'started_at', 'renews_at', 'billing_history',
] as const;
