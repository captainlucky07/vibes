import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { SubscriptionPlan, BusinessSubscription } from './types';

export const {
  listSubscriptionPlans, updateSubscriptionPlan,
  listBusinessSubscriptions, createBusinessSubscription, updateBusinessSubscription,
} = resolve('subscriptions', { base44, supabase });
