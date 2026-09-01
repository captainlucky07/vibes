/**
 * Phase 1 Step 18 — PROMOTIONS-domain migration.
 *
 * Prereqs: Step 5 (users), Step 7 (venues) / Step 14B (business applications),
 * Step 8 (events).
 *
 * Two Base44 entities:
 *   - `PromotionProduct`  → `public.promotion_products` (0011). The paid-campaign
 *       catalog. Upsert keyed on `code` (unique both sides). A fresh insert
 *       preserves the Base44 id (v4 UUID); an existing row (matched on `code`,
 *       the seed's rows included) keeps its id and only drifting fields update.
 *   - `Campaign`           → `public.campaigns` (0011).
 *       - `business_user_id` → Step-5 auth id → the owner's `business_owner`
 *         business (`business_members`). Unresolved user → `skipped(user-unresolved)`;
 *         resolved user with NO owned business → `skipped(no-business)` (run
 *         Step 7 / 14B first — never fabricated).
 *       - `product_code` → the migrated `promotion_products` row by `code`
 *         (`product_id` is nullable + `on delete restrict`) → null + note if unresolved.
 *       - `venue_id` / `event_id` → migrated row or null + note (`on delete set null`).
 *       - `budget` → `budget_zar`. `campaign_type`/`objective`/`status` → 1:1
 *         (status → the `campaign_status` enum, identical to Base44).
 *       - `post_id` / `music_preferences` / `venue_name` / `event_name` /
 *         `product_name` are DROPPED (no column; proven zero reads/writes).
 *       - the Base44 `Campaign.id` (v4 UUID) is reused; `created_date → created_at`.
 *
 * PURE mapping below; the engine takes an admin client. Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const PROMOTION_MIGRATION_VERSION = 'phase1-step18-promotions-v1';

const CAMPAIGN_STATUS = new Set(['draft', 'pending_payment', 'active', 'paused', 'completed', 'rejected']);
const PRODUCT_STATUS = new Set(['active', 'archived']);

/** `promotion_products` columns this migration compares/owns. */
export const PRODUCT_COLUMNS = [
  'name', 'description', 'price_zar', 'billing_period', 'features', 'limits', 'status', 'sort_order',
];
/** `campaigns` columns this migration compares/owns (FK cols / id / timestamps excluded). */
export const CAMPAIGN_COLUMNS = [
  'campaign_type', 'objective', 'budget_zar', 'price_zar', 'start_date', 'end_date',
  'target_location', 'target_audience', 'age_target', 'status', 'admin_feedback',
];

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function intNonNeg(v) { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n >= 0 ? n : 0; }
function arr(v) { return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
function dateOnly(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v !== 'string' || !v.trim()) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v.trim());
  return m ? m[1] : null;
}
function instant(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
export function instantEq(a, b) {
  const x = a == null || a === '' ? null : Date.parse(a);
  const y = b == null || b === '' ? null : Date.parse(b);
  return x === y;
}
/** Column-aware equality: dates by calendar day, numeric by value, else `sameValue`. */
export function campColEq(col, dbVal, targetVal) {
  if (col === 'start_date' || col === 'end_date') return dateOnly(dbVal) === dateOnly(targetVal);
  if (col === 'budget_zar' || col === 'price_zar') return Number(dbVal ?? 0) === Number(targetVal ?? 0);
  return sameValue(dbVal, targetVal);
}
export function productColEq(col, dbVal, targetVal) {
  if (col === 'price_zar') return Number(dbVal ?? 0) === Number(targetVal ?? 0);
  return sameValue(dbVal, targetVal);
}

/* --------------------------------------------------------------- product catalog */

/** Map one Base44 `PromotionProduct` → the Supabase column values. Pure. */
export function mapProductRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const code = str(src?.code);
  if (!code) return { ok: false, reason: 'missing-code', legacyId };

  return {
    ok: true,
    legacyId,
    keepUuid: isUuid(legacyId),
    rowId: isUuid(legacyId) ? legacyId.toLowerCase() : null,
    code,
    row: {
      name: str(src?.name) ?? code,
      description: str(src?.description),
      price_zar: num(src?.price_zar),
      billing_period: str(src?.billing_period) ?? 'per_campaign',
      features: arr(src?.features),
      limits: str(src?.limits),
      status: PRODUCT_STATUS.has(src?.status) ? src.status : 'active',
      sort_order: intNonNeg(src?.sort_order),
    },
  };
}

/** get-or-create the catalog row for a product, keyed on `code`. */
export async function migrateProductOne(admin, plan, { apply }) {
  const notes = [];
  const { data: existing, error } = await admin
    .from('promotion_products').select('*').eq('code', plan.code).maybeSingle();
  if (error) throw new Error(`promotion_products.select(${plan.code}): ${error.message}`);

  const changed = existing
    ? PRODUCT_COLUMNS.filter((k) => !productColEq(k, existing[k], plan.row[k]))
    : PRODUCT_COLUMNS.slice();

  let rowId = existing?.id ?? plan.rowId ?? null;
  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { code: plan.code, ...plan.row };
      if (plan.rowId) insert.id = plan.rowId;
      const res = await admin.from('promotion_products').insert(insert).select('id').single();
      if (res.error) throw new Error(`promotion_products.insert(${plan.code}): ${res.error.message}`);
      rowId = res.data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = plan.row[k];
      const { error: uErr } = await admin.from('promotion_products').update(patch).eq('id', existing.id);
      if (uErr) throw new Error(`promotion_products.update(${existing.id}): ${uErr.message}`);
    }
  } else {
    action = 'unchanged';
  }
  return { kind: 'promotion_product', legacyId: plan.legacyId, code: plan.code, rowId, action, changed, notes };
}

/* ---------------------------------------------------------------------- campaigns */

/** Map one Base44 `Campaign` → the Supabase column values. Pure. */
export function mapCampaignRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const ownerLegacyId = src?.business_user_id != null ? String(src.business_user_id) : null;
  if (!ownerLegacyId) return { ok: false, reason: 'missing-business-user', legacyId };
  const campaignType = str(src?.campaign_type);
  if (!campaignType) return { ok: false, reason: 'missing-campaign-type', legacyId };

  const createdAt = instant(src?.created_date ?? src?.created_at);

  return {
    ok: true,
    legacyId,
    keepUuid: isUuid(legacyId),
    rowId: isUuid(legacyId) ? legacyId.toLowerCase() : null,
    ownerLegacyId,
    venueLegacyId: src?.venue_id != null ? String(src.venue_id) : null,
    eventLegacyId: src?.event_id != null ? String(src.event_id) : null,
    productCode: str(src?.product_code),
    createdAt,
    createdMs: createdAt ? Date.parse(createdAt) : 0,
    row: {
      campaign_type: campaignType,
      objective: str(src?.objective),
      budget_zar: num(src?.budget ?? src?.budget_zar),
      price_zar: num(src?.price_zar),
      start_date: dateOnly(src?.start_date),
      end_date: dateOnly(src?.end_date),
      target_location: str(src?.target_location),
      target_audience: str(src?.target_audience),
      age_target: str(src?.age_target),
      status: CAMPAIGN_STATUS.has(src?.status) ? src.status : 'draft',
      admin_feedback: str(src?.admin_feedback),
    },
  };
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapCampaignRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map, venueIds:Set, eventIds:Set, productIdByCode:Map }} opts
 */
export async function migrateCampaignOne(admin, plan, { apply, authIdIndex, venueIds, eventIds, productIdByCode }) {
  const notes = [];

  const ownerId = authIdIndex.get(String(plan.ownerLegacyId).toLowerCase()) ?? null;
  if (!ownerId) {
    return {
      kind: 'campaign', legacyId: plan.legacyId, rowId: null, action: 'skipped(user-unresolved)', changed: [],
      notes: [`business_user ${plan.ownerLegacyId} not migrated (run Step 5) — campaign NOT created`],
    };
  }

  const { data: mem, error: mErr } = await admin
    .from('business_members').select('business_id')
    .eq('user_id', ownerId).eq('role', 'business_owner').limit(1).maybeSingle();
  if (mErr) throw new Error(`business_members(${ownerId}): ${mErr.message}`);
  const businessId = mem?.business_id ?? null;
  if (!businessId) {
    return {
      kind: 'campaign', legacyId: plan.legacyId, rowId: null, action: 'skipped(no-business)', changed: [], ownerId,
      notes: [`user ${ownerId} owns no business (run Step 7 / 14B first) — campaign NOT created`],
    };
  }

  const venueId = plan.venueLegacyId
    ? (venueIds.has(String(plan.venueLegacyId).toLowerCase()) ? String(plan.venueLegacyId).toLowerCase() : null)
    : null;
  if (plan.venueLegacyId && !venueId) notes.push(`venue ${plan.venueLegacyId} not migrated — venue_id null`);

  const eventId = plan.eventLegacyId
    ? (eventIds.has(String(plan.eventLegacyId).toLowerCase()) ? String(plan.eventLegacyId).toLowerCase() : null)
    : null;
  if (plan.eventLegacyId && !eventId) notes.push(`event ${plan.eventLegacyId} not migrated — event_id null`);

  const productId = plan.productCode ? (productIdByCode.get(plan.productCode) ?? null) : null;
  if (plan.productCode && !productId) notes.push(`product_code ${JSON.stringify(plan.productCode)} has no catalog row — product_id null`);

  const target = { ...plan.row, business_id: businessId, venue_id: venueId, event_id: eventId, product_id: productId };
  const cols = [...CAMPAIGN_COLUMNS, 'venue_id', 'event_id', 'product_id'];

  // locate an existing row.
  //   - preserved UUID → the only identity that matters; not found → a NEW row.
  //   - non-UUID legacy id → best-effort match on (business, campaign_type, created_at).
  let existing = null;
  if (plan.rowId) {
    const { data, error } = await admin.from('campaigns').select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`campaigns.select(${plan.rowId}): ${error.message}`);
    existing = data;
  } else {
    let q = admin.from('campaigns').select('*').eq('business_id', businessId).eq('campaign_type', plan.row.campaign_type);
    if (plan.createdAt) q = q.eq('created_at', plan.createdAt);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw new Error(`campaigns.select(fallback ${businessId}): ${error.message}`);
    existing = data;
    if (existing) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on (business, campaign_type, created_at)`);
  }

  const eqFor = (k) => (['venue_id', 'event_id', 'product_id'].includes(k)
    ? String(existing?.[k] ?? '').toLowerCase() === String(target[k] ?? '').toLowerCase()
    : campColEq(k, existing?.[k], target[k]));
  const changed = existing ? cols.filter((k) => !eqFor(k)) : cols.slice();

  if (existing && plan.createdAt && !instantEq(existing.created_at, plan.createdAt)) {
    notes.push(`created_at drift: db ${existing.created_at} vs export ${plan.createdAt} (left as-is)`);
  }

  let rowId = existing?.id ?? plan.rowId ?? null;
  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { ...target };
      if (plan.rowId) insert.id = plan.rowId;
      if (plan.createdAt) insert.created_at = plan.createdAt;
      const res = await admin.from('campaigns').insert(insert).select('id').single();
      if (res.error) throw new Error(`campaigns.insert(${plan.legacyId}): ${res.error.message}`);
      rowId = res.data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from('campaigns').update(patch).eq('id', existing.id);
      if (error) throw new Error(`campaigns.update(${existing.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }

  return { kind: 'campaign', legacyId: plan.legacyId, rowId, action, changed, ownerId, businessId, venueId, eventId, productId, notes };
}

/* --------------------------------------------------------------- id loaders */

/** Map<code, promotion_products.id> for the currently-migrated catalog. */
export async function loadProductIdByCode(admin) {
  const out = new Map();
  const { data, error } = await admin.from('promotion_products').select('id, code');
  if (error) throw error;
  for (const r of data ?? []) out.set(String(r.code), String(r.id));
  return out;
}

/* --------------------------------------------------------------- pre-flight */

export function analyzePromotions({ products = [], campaigns = [] } = {}, ctx = {}) {
  const prodList = Array.isArray(products) ? products : [];
  const campList = Array.isArray(campaigns) ? campaigns : [];

  const productUnmappable = [];
  const codes = new Set();
  for (const src of prodList) {
    const m = mapProductRow(src);
    if (!m.ok) productUnmappable.push({ legacyId: m.legacyId, reason: m.reason });
    else codes.add(m.code);
  }

  const campaignUnmappable = [];
  const missingUser = [];
  const missingVenue = [];
  const missingEvent = [];
  const unknownProductCode = [];
  const byId = new Map();
  let campaignMappable = 0;
  for (const src of campList) {
    const m = mapCampaignRow(src);
    if (!m.ok) { campaignUnmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    campaignMappable += 1;
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
    if (ctx.authIdIndex && !ctx.authIdIndex.get(String(m.ownerLegacyId).toLowerCase())) {
      missingUser.push({ legacyId: m.legacyId, ownerLegacyId: m.ownerLegacyId });
    }
    if (ctx.venueIds && m.venueLegacyId && !ctx.venueIds.has(String(m.venueLegacyId).toLowerCase())) {
      missingVenue.push({ legacyId: m.legacyId, venueLegacyId: m.venueLegacyId });
    }
    if (ctx.eventIds && m.eventLegacyId && !ctx.eventIds.has(String(m.eventLegacyId).toLowerCase())) {
      missingEvent.push({ legacyId: m.legacyId, eventLegacyId: m.eventLegacyId });
    }
    if (m.productCode && !codes.has(m.productCode) && !(ctx.productIdByCode && ctx.productIdByCode.has(m.productCode))) {
      unknownProductCode.push({ legacyId: m.legacyId, productCode: m.productCode });
    }
  }

  return {
    version: PROMOTION_MIGRATION_VERSION,
    products: {
      count: prodList.length,
      mappable: prodList.length - productUnmappable.length,
      unmappable: productUnmappable,
      codes: [...codes],
    },
    campaigns: {
      count: campList.length,
      mappable: campaignMappable,
      unmappable: campaignUnmappable,
      missingUser,
      missingVenue,
      missingEvent,
      unknownProductCode,
      duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
    },
  };
}
