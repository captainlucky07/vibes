/**
 * Phase 1 Step 17 — SUBSCRIPTIONS-domain migration.
 *
 * Prereqs: Step 5 (users), Step 7 (venues) / Step 14B (business applications) —
 * whichever synthesised the owner's `businesses` + `business_owner` membership.
 *
 * Two Base44 entities:
 *   - `SubscriptionPlan`     → `public.subscription_plans` (0011). Catalog.
 *       Upsert keyed on `code` (unique both sides). A fresh insert preserves the
 *       Base44 id when it is a v4 UUID; an existing row (matched on `code`, incl.
 *       the seed) keeps its id and only drifting fields are updated.
 *   - `BusinessSubscription` → `public.business_subscriptions` (0011).
 *       - `business_user_id` → the Step-5 auth id → the owner's `business_owner`
 *         business (`business_members`). Unresolved user → `skipped(user-unresolved)`.
 *         Resolved user with NO owned business → `skipped(no-business)` (reported,
 *         never fabricated — run Step 7 / 14B first).
 *       - `plan_id` / `plan_code` → the migrated `subscription_plans` row, matched
 *         on `code`. `plan_id` is NOT NULL + `on delete restrict`, so an
 *         unresolved plan → `skipped(plan-unresolved)`.
 *       - ONE subscription per business: process newest-first, keep the first,
 *         later rows → `skipped(superseded)`.
 *       - Preserve the Base44 `BusinessSubscription.id` (v4 UUID).
 *       - `venue_id` / `venue_name` are DROPPED (no column, no consumer).
 *
 * PURE mapping below; the engine takes an admin client. Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const SUBSCRIPTION_MIGRATION_VERSION = 'phase1-step17-subscriptions-v1';

const PLAN_CODES = new Set(['free', 'pro', 'premium']);
const PLAN_STATUS = new Set(['active', 'archived']);
const SUB_STATUS = new Set(['active', 'requested', 'trialing', 'past_due', 'cancelled', 'expired']);
const BILLING_PERIOD = new Set(['monthly', 'yearly']);

/** `subscription_plans` columns this migration compares/owns. */
export const PLAN_COLUMNS = [
  'name', 'description', 'price_zar', 'billing_period', 'features',
  'max_events', 'featured_slots', 'analytics_access', 'priority_support',
  'status', 'sort_order',
];
/** `business_subscriptions` columns this migration compares/owns (FK cols / id / timestamps excluded). */
export const SUB_COLUMNS = ['status', 'started_at', 'renews_at', 'requested_at', 'billing_history'];

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function intNonNeg(v) { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n >= 0 ? n : 0; }
function arr(v) { return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
function jsonArr(v) { return Array.isArray(v) ? v : []; }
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

const TIMESTAMP_COLS = new Set(['started_at', 'renews_at', 'requested_at']);
function jsonEq(a, b) {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}
/** Column-aware equality: timestamptz by instant, jsonb by value, else `sameValue`. */
export function subColEq(col, dbVal, targetVal) {
  if (TIMESTAMP_COLS.has(col)) return instantEq(dbVal, targetVal);
  if (col === 'billing_history') return jsonEq(dbVal, targetVal);
  if (col === 'plan_id') return String(dbVal ?? '').toLowerCase() === String(targetVal ?? '').toLowerCase();
  return sameValue(dbVal, targetVal);
}

/* --------------------------------------------------------------- plan catalog */

/** Map one Base44 `SubscriptionPlan` → the Supabase column values. Pure. */
export function mapPlanRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const code = str(src?.code);
  if (!code) return { ok: false, reason: 'missing-code', legacyId };
  if (!PLAN_CODES.has(code)) return { ok: false, reason: `bad-plan-code:${code}`, legacyId };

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
      billing_period: BILLING_PERIOD.has(src?.billing_period) ? src.billing_period : 'monthly',
      features: arr(src?.features),
      max_events: intNonNeg(src?.max_events),
      featured_slots: intNonNeg(src?.featured_slots),
      analytics_access: src?.analytics_access === true,
      priority_support: src?.priority_support === true,
      status: PLAN_STATUS.has(src?.status) ? src.status : 'active',
      sort_order: intNonNeg(src?.sort_order),
    },
  };
}

/** get-or-create the catalog row for a plan, keyed on `code`. */
export async function migratePlanOne(admin, plan, { apply }) {
  const notes = [];
  const { data: existing, error } = await admin
    .from('subscription_plans').select('*').eq('code', plan.code).maybeSingle();
  if (error) throw new Error(`subscription_plans.select(${plan.code}): ${error.message}`);

  const changed = existing ? PLAN_COLUMNS.filter((k) => !sameValue(existing[k], plan.row[k])) : PLAN_COLUMNS.slice();

  let rowId = existing?.id ?? plan.rowId ?? null;
  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { code: plan.code, ...plan.row };
      if (plan.rowId) insert.id = plan.rowId;
      const res = await admin.from('subscription_plans').insert(insert).select('id').single();
      if (res.error) throw new Error(`subscription_plans.insert(${plan.code}): ${res.error.message}`);
      rowId = res.data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = plan.row[k];
      const { error: uErr } = await admin.from('subscription_plans').update(patch).eq('id', existing.id);
      if (uErr) throw new Error(`subscription_plans.update(${existing.id}): ${uErr.message}`);
    }
  } else {
    action = 'unchanged';
  }
  return { kind: 'subscription_plan', legacyId: plan.legacyId, code: plan.code, rowId, action, changed, notes };
}

/* ------------------------------------------------------- business subscription */

/** Map one Base44 `BusinessSubscription` → the Supabase column values. Pure. */
export function mapBusinessSubscriptionRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const ownerLegacyId = src?.business_user_id != null ? String(src.business_user_id) : null;
  if (!ownerLegacyId) return { ok: false, reason: 'missing-business-user', legacyId };

  const planCode = str(src?.plan_code);
  const createdAt = instant(src?.created_date ?? src?.created_at);

  return {
    ok: true,
    legacyId,
    keepUuid: isUuid(legacyId),
    rowId: isUuid(legacyId) ? legacyId.toLowerCase() : null,
    ownerLegacyId,
    planCode, // raw Base44 plan_code; validity checked by the engine / analyze
    planLegacyId: src?.plan_id != null ? String(src.plan_id) : null,
    createdAt,
    createdMs: createdAt ? Date.parse(createdAt) : 0,
    row: {
      status: SUB_STATUS.has(src?.status) ? src.status : 'requested',
      started_at: instant(src?.started_at),
      renews_at: instant(src?.renews_at),
      requested_at: instant(src?.requested_at),
      billing_history: jsonArr(src?.billing_history),
    },
  };
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapBusinessSubscriptionRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map, planIdByCode:Map, seenBusinesses:Set }} opts
 */
export async function migrateBusinessSubscriptionOne(admin, plan, { apply, authIdIndex, planIdByCode, seenBusinesses }) {
  const notes = [];

  const ownerId = authIdIndex.get(String(plan.ownerLegacyId).toLowerCase()) ?? null;
  if (!ownerId) {
    return {
      kind: 'business_subscription', legacyId: plan.legacyId, rowId: null,
      action: 'skipped(user-unresolved)', changed: [],
      notes: [`business_user ${plan.ownerLegacyId} not migrated (run Step 5) — subscription NOT created`],
    };
  }

  const { data: mem, error: mErr } = await admin
    .from('business_members').select('business_id')
    .eq('user_id', ownerId).eq('role', 'business_owner').limit(1).maybeSingle();
  if (mErr) throw new Error(`business_members(${ownerId}): ${mErr.message}`);
  const businessId = mem?.business_id ?? null;
  if (!businessId) {
    return {
      kind: 'business_subscription', legacyId: plan.legacyId, rowId: null,
      action: 'skipped(no-business)', changed: [], ownerId,
      notes: [`user ${ownerId} owns no business (run Step 7 / 14B first) — subscription NOT created`],
    };
  }

  const planId = plan.planCode ? (planIdByCode.get(plan.planCode) ?? null) : null;
  if (!planId) {
    return {
      kind: 'business_subscription', legacyId: plan.legacyId, rowId: null,
      action: 'skipped(plan-unresolved)', changed: [], ownerId, businessId,
      notes: [`plan_code ${JSON.stringify(plan.planCode)} has no migrated subscription_plans row — subscription NOT created`],
    };
  }

  // locate an existing row.
  //   - preserved UUID → the only identity that matters; not found → a NEW row
  //     (the seenBusinesses dedup below then makes it skipped(superseded)).
  //   - non-UUID legacy id → best-effort match on the business's subscription.
  let existing = null;
  if (plan.rowId) {
    const { data, error } = await admin.from('business_subscriptions').select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`business_subscriptions.select(${plan.rowId}): ${error.message}`);
    existing = data;
  } else {
    const { data, error } = await admin.from('business_subscriptions').select('*')
      .eq('business_id', businessId).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error(`business_subscriptions.select(biz ${businessId}): ${error.message}`);
    existing = data;
    if (existing) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on the business's subscription`);
  }

  if (!existing && seenBusinesses.has(businessId)) {
    return {
      kind: 'business_subscription', legacyId: plan.legacyId, rowId: null,
      action: 'skipped(superseded)', changed: [], ownerId, businessId,
      notes: [`business ${businessId} already has a migrated subscription (newer wins)`],
    };
  }

  const target = { ...plan.row, business_id: businessId, plan_id: planId };
  const cols = [...SUB_COLUMNS, 'plan_id'];
  const changed = existing ? cols.filter((k) => !subColEq(k, existing[k], target[k])) : cols.slice();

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
      const res = await admin.from('business_subscriptions').insert(insert).select('id').single();
      if (res.error) {
        if (res.error.code === '23505' || /duplicate key value|unique/i.test(res.error.message ?? '')) {
          return {
            kind: 'business_subscription', legacyId: plan.legacyId, rowId: null,
            action: 'skipped(superseded)', changed: [], ownerId, businessId,
            notes: ['one-active unique violation — kept the existing subscription'],
          };
        }
        throw new Error(`business_subscriptions.insert(${plan.legacyId}): ${res.error.message}`);
      }
      rowId = res.data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
    seenBusinesses.add(businessId);
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from('business_subscriptions').update(patch).eq('id', existing.id);
      if (error) throw new Error(`business_subscriptions.update(${existing.id}): ${error.message}`);
    }
    seenBusinesses.add(businessId);
  } else {
    action = 'unchanged';
    seenBusinesses.add(businessId);
  }

  return {
    kind: 'business_subscription', legacyId: plan.legacyId, rowId, action, changed,
    ownerId, businessId, planId, planCode: plan.planCode, notes,
  };
}

/* --------------------------------------------------------------- id loaders */

/** Map<code, subscription_plans.id> for the currently-migrated catalog. */
export async function loadPlanIdByCode(admin) {
  const out = new Map();
  const { data, error } = await admin.from('subscription_plans').select('id, code');
  if (error) throw error;
  for (const r of data ?? []) out.set(String(r.code), String(r.id));
  return out;
}

/* --------------------------------------------------------------- pre-flight */

export function analyzeSubscriptions({ plans = [], subscriptions = [] } = {}, ctx = {}) {
  const planList = Array.isArray(plans) ? plans : [];
  const subList = Array.isArray(subscriptions) ? subscriptions : [];

  const planUnmappable = [];
  const codesInExport = new Set();
  for (const src of planList) {
    const m = mapPlanRow(src);
    if (!m.ok) planUnmappable.push({ legacyId: m.legacyId, reason: m.reason });
    else codesInExport.add(m.code);
  }

  const subUnmappable = [];
  const missingUser = [];
  const unknownPlanCode = [];
  const byId = new Map();
  let subMappable = 0;
  for (const src of subList) {
    const m = mapBusinessSubscriptionRow(src);
    if (!m.ok) { subUnmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    subMappable += 1;
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
    if (ctx.authIdIndex && !ctx.authIdIndex.get(String(m.ownerLegacyId).toLowerCase())) {
      missingUser.push({ legacyId: m.legacyId, ownerLegacyId: m.ownerLegacyId });
    }
    if (!m.planCode || !PLAN_CODES.has(m.planCode)) {
      unknownPlanCode.push({ legacyId: m.legacyId, planCode: m.planCode });
    }
  }

  return {
    version: SUBSCRIPTION_MIGRATION_VERSION,
    plans: {
      count: planList.length,
      mappable: planList.length - planUnmappable.length,
      unmappable: planUnmappable,
      codes: [...codesInExport],
    },
    subscriptions: {
      count: subList.length,
      mappable: subMappable,
      unmappable: subUnmappable,
      missingUser,
      unknownPlanCode,
      duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
    },
  };
}
