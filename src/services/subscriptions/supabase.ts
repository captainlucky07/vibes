/**
 * Supabase provider for the Subscriptions domain (Phase 1 Step 17). Selected only
 * when `VITE_BACKEND_subscriptions=supabase` (staging). Production keeps the flag
 * unset and stays on Base44; `subscriptions/base44.ts` is unchanged.
 *
 * DATA MODEL
 *   subscription_plans     — the catalog (public read, admin write)
 *   business_subscriptions — one per business; `plan_id` → subscription_plans
 *        ↑ business_id (resolved from the caller via `business_members`)
 *
 * SECURITY MODEL — relied on, never weakened (migration 0017):
 *   - `subscription_plans_select` = `using (true)`; `subscription_plans_write`
 *     (all) = `is_admin()`. `updateSubscriptionPlan` is a direct RLS'd write that
 *     only succeeds for an admin session.
 *   - `business_subscriptions_select` = `is_admin() OR business_member_of(business_id)`.
 *   - `business_subscriptions_insert` = `business_member_of(business_id) =
 *     'business_owner' AND status = 'requested'` — so `createBusinessSubscription`
 *     is a direct client insert: the provider resolves the caller's OWNED
 *     business id, never trusting a client-supplied `business_user_id`.
 *   - `business_subscriptions_update` USING = owner|admin; CHECK restricts the
 *     owner to `status in ('requested','cancelled')`.
 * The browser only ever holds the anon key + the user's session. There is no
 * Edge Function and no service-role use here.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import {
  type SubscriptionPlan, type BusinessSubscription,
  SUB_STATUSES, PLAN_WRITE_FIELDS, SUB_CREATE_FIELDS, SUB_UPDATE_FIELDS,
} from './types';

const SUB_SELECT = '*, subscription_plans(code, name, billing_period, price_zar)';
const SUB_STATUS = new Set<string>(SUB_STATUSES);

/* -------------------------------------------------------------------------- */
/*  shape mappers                                                              */
/* -------------------------------------------------------------------------- */

/** `subscription_plans` row → the Base44 `SubscriptionPlan` shape. */
function toPlan(row: Record<string, unknown> | null): SubscriptionPlan {
  const r = row ?? {};
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.updated_at;
  return out as SubscriptionPlan;
}

/** `business_subscriptions` row (+ `subscription_plans` embed) → the Base44 shape. */
function toSub(row: Record<string, unknown> | null): BusinessSubscription {
  const r = row ?? {};
  const plan = (r.subscription_plans as Record<string, unknown> | null) ?? {};
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    plan_code: (plan.code as string | undefined) ?? (r.plan_code as string | undefined),
    plan_name: (plan.name as string | undefined) ?? (r.plan_name as string | undefined),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.subscription_plans;
  delete out.business_id;        // internal — not a Base44 field
  delete out.current_period_end; // no Base44 field
  delete out.updated_at;
  return out as BusinessSubscription;
}

/* -------------------------------------------------------------------------- */
/*  helpers                                                                    */
/* -------------------------------------------------------------------------- */

async function sessionUserId(): Promise<string | null> {
  const { data } = await getSupabase().auth.getUser();
  return data.user?.id ?? null;
}

/** Business ids the given user is a member of (RLS lets a user read their own). */
async function businessIdsForUser(userId: string): Promise<string[]> {
  const { data, error } = await getSupabase()
    .from('business_members').select('business_id').eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map((m) => m.business_id as string);
}

/** The single business the caller OWNS (`role = 'business_owner'`), or null. */
async function ownedBusinessId(): Promise<string | null> {
  const uid = await sessionUserId();
  if (!uid) return null;
  const { data, error } = await getSupabase()
    .from('business_members').select('business_id')
    .eq('user_id', uid).eq('role', 'business_owner').limit(1).maybeSingle();
  if (error) throw error;
  return data?.business_id ?? null;
}

/** `-created_date` / `sort_order` / `-status` … → a PostgREST `.order()`. */
function sortColumn(sort: string): { col: string; ascending: boolean } {
  const desc = sort.startsWith('-');
  const raw = desc ? sort.slice(1) : sort;
  return { col: raw === 'created_date' ? 'created_at' : raw, ascending: !desc };
}

/* -------------------------------------------------------------------------- */
/*  plan catalog                                                               */
/* -------------------------------------------------------------------------- */

export async function listSubscriptionPlans(params: ListParams = {}): Promise<SubscriptionPlan[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('subscription_plans').select('*');

  for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
    if (k === 'created_date') continue;
    q = q.eq(k, v as never); // code / status / sort_order are real columns
  }
  if (sort) { const s = sortColumn(sort); q = q.order(s.col, { ascending: s.ascending }); }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toPlan);
}

export async function updateSubscriptionPlan(
  id: string, data: Partial<SubscriptionPlan>,
): Promise<SubscriptionPlan> {
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if ((PLAN_WRITE_FIELDS as readonly string[]).includes(k)) patch[k] = v;
  }
  if (Object.keys(patch).length === 0) throw new Error('updateSubscriptionPlan: no permitted fields in the patch');

  const { data: row, error } = await getSupabase()
    .from('subscription_plans').update(patch).eq('id', id).select('*').maybeSingle();
  if (error) throw error;
  if (!row) throw new Error('updateSubscriptionPlan: not permitted (admin only)');
  return toPlan(row);
}

/* -------------------------------------------------------------------------- */
/*  a business's subscription                                                  */
/* -------------------------------------------------------------------------- */

export async function listBusinessSubscriptions(params: ListParams = {}): Promise<BusinessSubscription[]> {
  const { where = {}, sort, limit } = params;
  const { business_user_id: businessUserId, created_date: _cd, ...rest } = where as Record<string, unknown>;

  let q = getSupabase().from('business_subscriptions').select(SUB_SELECT);

  if (businessUserId != null) {
    const ids = await businessIdsForUser(String(businessUserId));
    if (ids.length === 0) return [];
    q = q.in('business_id', ids);
  }
  for (const [k, v] of Object.entries(rest)) q = q.eq(k, v as never);
  if (sort) { const s = sortColumn(sort); q = q.order(s.col, { ascending: s.ascending }); }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toSub);
}

export async function createBusinessSubscription(
  data: Partial<BusinessSubscription>,
): Promise<BusinessSubscription> {
  const businessId = await ownedBusinessId();
  if (!businessId) {
    throw new Error('createBusinessSubscription: no business found for you — register your business first');
  }

  const row: Record<string, unknown> = { business_id: businessId, status: 'requested' };
  for (const [k, v] of Object.entries(data)) {
    if ((SUB_CREATE_FIELDS as readonly string[]).includes(k) && v != null && v !== '') row[k] = v;
  }
  if (!row.plan_id) throw new Error('createBusinessSubscription: plan_id is required');
  if (!row.requested_at) row.requested_at = new Date().toISOString();

  const { data: created, error } = await getSupabase()
    .from('business_subscriptions').insert(row).select(SUB_SELECT).single();
  if (error) {
    if (/row-level security/i.test(error.message)) {
      throw new Error('createBusinessSubscription: not permitted (business owner only)');
    }
    throw error;
  }
  return toSub(created);
}

export async function updateBusinessSubscription(
  id: string, data: Partial<BusinessSubscription>,
): Promise<BusinessSubscription> {
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (!(SUB_UPDATE_FIELDS as readonly string[]).includes(k)) continue;
    if (k === 'status' && typeof v === 'string' && !SUB_STATUS.has(v)) continue;
    patch[k] = v;
  }
  if (Object.keys(patch).length === 0) throw new Error('updateBusinessSubscription: no permitted fields in the patch');

  const { data: row, error } = await getSupabase()
    .from('business_subscriptions').update(patch).eq('id', id).select(SUB_SELECT).maybeSingle();
  if (error) throw error;
  if (!row) throw new Error('updateBusinessSubscription: not permitted (business owner or admin only)');
  return toSub(row);
}
