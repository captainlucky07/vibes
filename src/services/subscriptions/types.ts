/**
 * Subscription plans (catalog) + a business's subscription. Step 3: Base44
 * `SubscriptionPlan` / `BusinessSubscription` pass-through.
 * Targets: `business_user_id`→`businessId`, `plan_id`→`planId`, `plan_code`→`planCode`.
 */
export interface SubscriptionPlan {
  id: string;
  code?: string;
  name?: string;
  price_zar?: number;
  sort_order?: number;
  status?: string;
  [k: string]: unknown;
}

export interface BusinessSubscription {
  id: string;
  business_user_id?: string;
  plan_id?: string;
  plan_code?: string;
  plan_name?: string;
  status?: string;
  requested_at?: string;
  created_date?: string;
  [k: string]: unknown;
}
