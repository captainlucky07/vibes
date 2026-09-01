/**
 * Supabase provider for the Promotions domain (Phase 1 Step 18). Selected only
 * when `VITE_BACKEND_promotions=supabase` (staging). Production keeps the flag
 * unset and stays on Base44; `promotions/base44.ts` is unchanged.
 *
 * DATA MODEL
 *   promotion_products  — the paid-campaign catalog (public read, admin write)
 *   campaigns           — a business's ad-spend order; `product_id` → promotion_products
 *        ↑ business_id (resolved from the caller via `business_members`)
 *
 * SECURITY MODEL — relied on, never weakened (migration 0017):
 *   - `promotion_products_select` = `using (true)`; `promotion_products_write`
 *     (ALL) = `is_admin()`.
 *   - `campaigns_select` = `is_admin() OR business_member_of(business_id)` — NOT
 *     public. `budget_zar` / `admin_feedback` never leak.
 *   - `campaigns_insert` = `business_member_of(business_id) IS NOT NULL` — so
 *     `createCampaign` is a direct client insert: the provider resolves the
 *     caller's OWNED `business_id`, never trusting a client `business_user_id`,
 *     and clamps the status to `draft` / `pending_payment`.
 *   - `campaigns_update` USING = admin|member; CHECK restricts a member to
 *     `status in ('draft','rejected','pending_payment')` — a member cannot
 *     self-promote a campaign to `active`.
 * There is no Edge Function and no service-role use here. The browser only ever
 * holds the anon key + the user's session.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import {
  type Campaign, type PromotionProduct, type Promotion,
  CAMPAIGN_STATUSES, CAMPAIGN_CREATE_STATUSES, CAMPAIGN_WRITE_FIELDS, PRODUCT_WRITE_FIELDS,
} from './types';

const CAMPAIGN_SELECT = '*, venues(name), events(title), promotion_products(name, code)';
const CAMPAIGN_STATUS = new Set<string>(CAMPAIGN_STATUSES);
const CAMPAIGN_CREATE_STATUS = new Set<string>(CAMPAIGN_CREATE_STATUSES);

/* -------------------------------------------------------------------------- */
/*  shape mappers                                                              */
/* -------------------------------------------------------------------------- */

/** `campaigns` row (+ embeds) → the Base44 `Campaign` shape. */
function toCampaign(row: Record<string, unknown> | null): Campaign {
  const r = row ?? {};
  const venue = (r.venues as Record<string, unknown> | null) ?? {};
  const event = (r.events as Record<string, unknown> | null) ?? {};
  const product = (r.promotion_products as Record<string, unknown> | null) ?? {};
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    budget: (r.budget_zar as number | undefined) ?? (r.budget as number | undefined),
    venue_name: (venue.name as string | undefined) ?? (r.venue_name as string | undefined),
    event_name: (event.title as string | undefined) ?? (r.event_name as string | undefined),
    product_name: (product.name as string | undefined) ?? (r.product_name as string | undefined),
    product_code: (product.code as string | undefined) ?? (r.product_code as string | undefined),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.venues;
  delete out.events;
  delete out.promotion_products;
  delete out.budget_zar;
  delete out.business_id;   // internal — not a Base44 field
  delete out.product_id;    // internal — surfaced as product_code
  delete out.updated_at;
  return out as Campaign;
}

/** `promotion_products` row → the Base44 `PromotionProduct` shape. */
function toProduct(row: Record<string, unknown> | null): PromotionProduct {
  const r = row ?? {};
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.updated_at;
  return out as PromotionProduct;
}

function sortColumn(sort: string): { col: string; ascending: boolean } {
  const desc = sort.startsWith('-');
  const raw = desc ? sort.slice(1) : sort;
  return { col: raw === 'created_date' ? 'created_at' : raw, ascending: !desc };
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

/** Resolve a `promotion_products.code` → its id (catalog is public-read), or null. */
async function productIdForCode(code: unknown): Promise<string | null> {
  if (typeof code !== 'string' || !code) return null;
  const { data, error } = await getSupabase()
    .from('promotion_products').select('id').eq('code', code).maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

/** Map a Base44-shaped campaign patch to `campaigns` columns. */
async function toCampaignColumns(
  data: Partial<Campaign>, { forCreate }: { forCreate: boolean },
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (!(CAMPAIGN_WRITE_FIELDS as readonly string[]).includes(k)) continue;
    if (k === 'admin_feedback' && forCreate) continue;                 // admin-only note
    if (k === 'budget') { out.budget_zar = Number(v) || 0; continue; }
    if (k === 'product_code') { out.product_id = await productIdForCode(v); continue; }
    if (k === 'status') {
      if (typeof v !== 'string') continue;
      if (forCreate) { out.status = CAMPAIGN_CREATE_STATUS.has(v) ? v : 'draft'; continue; }
      if (!CAMPAIGN_STATUS.has(v)) continue;
      out.status = v;
      continue;
    }
    if ((k === 'venue_id' || k === 'event_id') && (v === '' || v === undefined)) { out[k] = null; continue; }
    out[k] = v;
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  campaigns                                                                  */
/* -------------------------------------------------------------------------- */

export async function listCampaigns(params: ListParams = {}): Promise<Campaign[]> {
  const { where = {}, sort, limit } = params;
  const { business_user_id: businessUserId, created_date: _cd, ...rest } = where as Record<string, unknown>;

  let q = getSupabase().from('campaigns').select(CAMPAIGN_SELECT);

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
  return (data ?? []).map(toCampaign);
}

export async function createCampaign(data: Partial<Campaign>): Promise<Campaign> {
  const businessId = await ownedBusinessId();
  if (!businessId) {
    throw new Error('createCampaign: no business found for you — register your business first');
  }

  const row = await toCampaignColumns(data, { forCreate: true });
  row.business_id = businessId;
  if (row.status == null) row.status = 'draft';
  if (!row.campaign_type) throw new Error('createCampaign: campaign_type is required');

  const { data: created, error } = await getSupabase()
    .from('campaigns').insert(row).select(CAMPAIGN_SELECT).single();
  if (error) {
    if (/row-level security/i.test(error.message)) {
      throw new Error('createCampaign: not permitted (business member only)');
    }
    throw error;
  }
  return toCampaign(created);
}

export async function updateCampaign(id: string, data: Partial<Campaign>): Promise<Campaign> {
  const patch = await toCampaignColumns(data, { forCreate: false });
  if (Object.keys(patch).length === 0) throw new Error('updateCampaign: no permitted fields in the patch');

  const { data: row, error } = await getSupabase()
    .from('campaigns').update(patch).eq('id', id).select(CAMPAIGN_SELECT).maybeSingle();
  if (error) {
    // a member editing an allowed (draft/rejected) row but pushing a disallowed
    // status (e.g. 'active') trips the RLS CHECK — same "not permitted" outcome.
    if (/row-level security/i.test(error.message)) {
      throw new Error('updateCampaign: not permitted (a member cannot set that status — only an admin can)');
    }
    throw error;
  }
  if (!row) throw new Error('updateCampaign: not permitted (business member while draft/rejected, or an admin)');
  return toCampaign(row);
}

/* -------------------------------------------------------------------------- */
/*  promotion product catalog                                                  */
/* -------------------------------------------------------------------------- */

export async function listPromotionProducts(params: ListParams = {}): Promise<PromotionProduct[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('promotion_products').select('*');

  for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
    if (k === 'created_date') continue;
    q = q.eq(k, v as never);
  }
  if (sort) { const s = sortColumn(sort); q = q.order(s.col, { ascending: s.ascending }); }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toProduct);
}

export async function createPromotionProduct(data: Partial<PromotionProduct>): Promise<PromotionProduct> {
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (k === 'code' || (PRODUCT_WRITE_FIELDS as readonly string[]).includes(k)) row[k] = v;
  }
  if (!row.code) throw new Error('createPromotionProduct: code is required');
  if (!row.name) throw new Error('createPromotionProduct: name is required');

  const { data: created, error } = await getSupabase()
    .from('promotion_products').insert(row).select('*').single();
  if (error) {
    if (/row-level security/i.test(error.message)) throw new Error('createPromotionProduct: not permitted (admin only)');
    throw error;
  }
  return toProduct(created);
}

export async function updatePromotionProduct(
  id: string, data: Partial<PromotionProduct>,
): Promise<PromotionProduct> {
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if ((PRODUCT_WRITE_FIELDS as readonly string[]).includes(k)) patch[k] = v;
  }
  if (Object.keys(patch).length === 0) throw new Error('updatePromotionProduct: no permitted fields in the patch');

  const { data: row, error } = await getSupabase()
    .from('promotion_products').update(patch).eq('id', id).select('*').maybeSingle();
  if (error) throw error;
  if (!row) throw new Error('updatePromotionProduct: not permitted (admin only)');
  return toProduct(row);
}

/* -------------------------------------------------------------------------- */
/*  legacy venue offers — deferred to Phase 2 (no Supabase table)             */
/* -------------------------------------------------------------------------- */

/**
 * The legacy Base44 `Promotion` (venue-authored public offer, read on the
 * `VenueProfile` "Offers" tab) has NO Supabase authoring path and no table — a
 * real venue-offers feature is deferred to Phase 2. Returning `[]` preserves the
 * exact current behaviour: the "Offers" tab renders its empty state, which is
 * all it can ever do today (nothing anywhere creates a `Promotion`).
 */
export async function listPromotions(_params: ListParams = {}): Promise<Promotion[]> {
  return [];
}
