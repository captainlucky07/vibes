import { table } from '../_base44';
import type { ListParams } from '../_shared';
import type { SubscriptionPlan, BusinessSubscription } from './types';

const Plans = table<SubscriptionPlan>('SubscriptionPlan');
const Subs = table<BusinessSubscription>('BusinessSubscription');

/* -------- plan catalog -------- */
export const listSubscriptionPlans = (params: ListParams = {}): Promise<SubscriptionPlan[]> =>
  Plans.list(params);
export const updateSubscriptionPlan = (
  id: string, data: Partial<SubscriptionPlan>,
): Promise<SubscriptionPlan> => Plans.update(id, data);

/* -------- a business's subscription -------- */
export const listBusinessSubscriptions = (params: ListParams = {}): Promise<BusinessSubscription[]> =>
  Subs.list(params);
export const createBusinessSubscription = (
  data: Partial<BusinessSubscription>,
): Promise<BusinessSubscription> => Subs.create(data);
export const updateBusinessSubscription = (
  id: string, data: Partial<BusinessSubscription>,
): Promise<BusinessSubscription> => Subs.update(id, data);
