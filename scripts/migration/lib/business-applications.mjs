/**
 * Phase 1 Step 14B — BUSINESS-APPLICATIONS migration.
 *
 * Prereqs: Step 5 (users), Step 7 (venues).
 *
 * The fat Base44 `BusinessApplication` is split into three Supabase tables:
 *   - `public.businesses`            — identity (legal_name, business_type, logo, contact)
 *   - `public.business_members`      — the owner (`role = 'business_owner'`)
 *   - `public.business_applications` — the vetting workflow (status, feedback, venue)
 *
 * Per application:
 *   - resolve `owner_id` → the Step-5 auth id. Unresolved → skipped, reported.
 *   - get-or-create the owner's business (`business_members` `business_owner`);
 *     an owner who already has a `createVenue`-synthesised business reuses it.
 *   - PRESERVE the Base44 `BusinessApplication.id` (a v4 UUID) as
 *     `business_applications.id` — the bridge `VerificationDocument.application_id`
 *     → `business_applications.id` → `business_id` → `businesses.id`.
 *   - `venue_id` → the migrated venue (Step 7), else null + note.
 *   - `reviewed_by` (the Base44 string `'admin'`, or a uuid) → `reviewer_id`
 *     (a designated admin uuid, or the resolved uuid, or null).
 *   - DROP the Base44-only write-only fields (address / website / social_links /
 *     representative_* / license_number / category / cover_url / photos /
 *     owner_name) — no live consumer.
 *   - `business_applications_open_uniq` (one non-terminal app per business) is
 *     stricter than Base44: process newest-first, keep the first open app per
 *     business, later duplicates → `skipped(duplicate-open)`.
 *
 * PURE mapping below; the engine takes an admin (service-role) client. Node CLI only.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const BIZAPP_MIGRATION_VERSION = 'phase1-step14b-business-applications-v1';

const APP_STATUS = new Set([
  'draft', 'submitted', 'under_review', 'more_info', 'approved', 'rejected', 'suspended',
]);
/** an application NOT in these statuses is "open" (the unique-index predicate). */
const TERMINAL = new Set(['approved', 'rejected']);

/** `business_applications` columns this migration compares/owns. */
export const BIZAPP_COLUMNS = ['status', 'liquor_license', 'admin_feedback'];
/** `businesses` identity columns this migration may fill. */
export const BUSINESS_COLUMNS = [
  'legal_name', 'trading_name', 'business_type', 'registration_number',
  'vat_number', 'contact_email', 'contact_phone', 'description', 'logo_path',
];

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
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

/** Map one Base44 `BusinessApplication` record → the Supabase column values. Pure. */
export function mapBusinessApplicationRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const ownerLegacyId = src?.owner_id != null ? String(src.owner_id) : null;
  if (!ownerLegacyId) return { ok: false, reason: 'missing-owner', legacyId };

  const keepUuid = isUuid(legacyId);
  const status = APP_STATUS.has(src?.status) ? src.status : 'draft';

  const business = {
    legal_name: str(src?.business_name),
    trading_name: str(src?.trading_name),
    business_type: str(src?.business_type) ?? 'other',
    registration_number: str(src?.registration_number),
    vat_number: str(src?.vat_number),
    contact_email: str(src?.contact_email),
    contact_phone: str(src?.contact_phone),
    description: str(src?.description),
    logo_path: str(src?.logo_url) ?? str(src?.logo_path),
  };

  const app = {
    status,
    liquor_license: src?.liquor_license === true,
    admin_feedback: str(src?.admin_feedback),
  };

  const createdAt = instant(src?.created_date ?? src?.created_at);

  return {
    ok: true,
    legacyId,
    keepUuid,
    appId: keepUuid ? legacyId.toLowerCase() : null,
    ownerLegacyId,
    venueLegacyId: src?.venue_id != null ? String(src.venue_id) : null,
    reviewedBy: str(src?.reviewed_by),
    submittedAt: instant(src?.submitted_at),
    reviewedAt: instant(src?.reviewed_at),
    createdAt,
    createdMs: createdAt ? Date.parse(createdAt) : 0,
    isOpen: !TERMINAL.has(status),
    business,
    app,
  };
}

/** Resolve `reviewed_by` (string) → a reviewer uuid, or null. */
function resolveReviewer(reviewedBy, { authIdIndex, adminUserId }) {
  if (!reviewedBy) return null;
  if (reviewedBy === 'admin') return adminUserId ?? null;
  return authIdIndex.get(String(reviewedBy).toLowerCase()) ?? null;
}

/** get-or-create the `business_owner` business for a resolved auth id. */
async function ownedBusinessId(admin, ownerId, business, { apply, notes }) {
  const { data: m, error: mErr } = await admin
    .from('business_members').select('business_id')
    .eq('user_id', ownerId).eq('role', 'business_owner').limit(1).maybeSingle();
  if (mErr) throw new Error(`business_members(${ownerId}): ${mErr.message}`);

  if (m) {
    // gap-fill descriptive columns on an existing (createVenue-synthesised) business
    if (apply) {
      const { data: biz } = await admin.from('businesses').select('*').eq('id', m.business_id).maybeSingle();
      const patch = {};
      for (const col of BUSINESS_COLUMNS) {
        if (business[col] != null && !biz?.[col]) patch[col] = business[col];
      }
      // a bootstrap legal_name equal to the business_type is a placeholder
      if (business.legal_name && biz && biz.legal_name === biz.business_type) patch.legal_name = business.legal_name;
      if (Object.keys(patch).length) await admin.from('businesses').update(patch).eq('id', m.business_id);
    }
    return { businessId: m.business_id, created: false };
  }

  if (!apply) return { businessId: null, created: true };

  const { data: biz, error: bErr } = await admin.from('businesses').insert({
    legal_name: business.legal_name || 'Business',
    business_type: business.business_type || 'other',
    trading_name: business.trading_name,
    registration_number: business.registration_number,
    vat_number: business.vat_number,
    contact_email: business.contact_email,
    contact_phone: business.contact_phone,
    description: business.description,
    logo_path: business.logo_path,
  }).select('id').single();
  if (bErr || !biz) throw new Error(`businesses.insert: ${bErr?.message ?? 'no row'}`);

  const { error: bmErr } = await admin.from('business_members')
    .insert({ business_id: biz.id, user_id: ownerId, role: 'business_owner' });
  if (bmErr) {
    await admin.from('businesses').delete().eq('id', biz.id);
    throw new Error(`business_members.insert: ${bmErr.message}`);
  }
  notes.push(`created business ${biz.id} + owner membership for ${ownerId}`);
  return { businessId: biz.id, created: true };
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapBusinessApplicationRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map, venueIds:Set, adminUserId:string|null,
 *           seenOpenBusinesses:Set }} opts
 */
export async function migrateBusinessApplicationOne(admin, plan, opts) {
  const { apply, authIdIndex, venueIds, adminUserId, seenOpenBusinesses } = opts;
  const notes = [];

  const ownerId = authIdIndex.get(String(plan.ownerLegacyId).toLowerCase()) ?? null;
  if (!ownerId) {
    return {
      kind: 'business_application', legacyId: plan.legacyId, rowId: null,
      action: 'skipped(owner-unresolved)', changed: [],
      notes: [`owner ${plan.ownerLegacyId} not migrated (run Step 5) — application NOT created`],
    };
  }

  const { businessId, created: bizCreated } = await ownedBusinessId(admin, ownerId, plan.business, { apply, notes });
  if (bizCreated) notes.push(apply ? 'bootstrapped a new business' : 'would bootstrap a new business');

  const venueId = plan.venueLegacyId
    ? (venueIds.has(String(plan.venueLegacyId).toLowerCase()) ? String(plan.venueLegacyId).toLowerCase() : null)
    : null;
  if (plan.venueLegacyId && !venueId) notes.push(`venue ${plan.venueLegacyId} not migrated — venue_id null`);

  const reviewerId = resolveReviewer(plan.reviewedBy, { authIdIndex, adminUserId });
  if (plan.reviewedBy && !reviewerId) notes.push(`reviewer ${plan.reviewedBy} unresolved — reviewer_id null`);

  const target = {
    business_id: businessId,
    status: plan.app.status,
    liquor_license: plan.app.liquor_license,
    admin_feedback: plan.app.admin_feedback,
    submitted_at: plan.submittedAt,
    reviewed_at: plan.reviewedAt,
    reviewer_id: reviewerId,
    venue_id: venueId,
  };

  // locate an existing row.
  //   - preserved UUID → the only identity that matters; not found → a new row.
  //   - non-UUID legacy id → best-effort match on the business's open application.
  let existing = null;
  if (plan.appId) {
    const { data, error } = await admin.from('business_applications').select('*').eq('id', plan.appId).maybeSingle();
    if (error) throw new Error(`business_applications.select(${plan.appId}): ${error.message}`);
    existing = data;
  } else if (businessId) {
    const { data, error } = await admin.from('business_applications').select('*')
      .eq('business_id', businessId).not('status', 'in', '(approved,rejected)')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error(`business_applications.select(open ${businessId}): ${error.message}`);
    existing = data;
    if (existing) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on the open application for the business`);
  }

  const changed = existing ? BIZAPP_COLUMNS.filter((k) => !sameValue(existing[k], target[k])) : BIZAPP_COLUMNS.slice();

  if (existing && plan.createdAt && !instantEq(existing.created_at, plan.createdAt)) {
    notes.push(`created_at drift: db ${existing.created_at} vs export ${plan.createdAt} (left as-is)`);
  }

  // one open application per business — dedup within the run (newest first)
  if (!existing && plan.isOpen && businessId) {
    if (seenOpenBusinesses.has(businessId)) {
      return {
        kind: 'business_application', legacyId: plan.legacyId, rowId: null,
        action: 'skipped(duplicate-open)', changed: [], businessId, ownerId,
        notes: [`business ${businessId} already has a migrated open application — business_applications_open_uniq`],
      };
    }
  }

  let action;
  let rowId = existing?.id ?? plan.appId ?? null;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { ...target };
      if (plan.appId) insert.id = plan.appId;
      if (plan.createdAt) insert.created_at = plan.createdAt;
      let res = await admin.from('business_applications').insert(insert).select('id').single();
      if (res.error && (res.error.code === '23505' || /duplicate key value|unique/i.test(res.error.message ?? ''))) {
        return {
          kind: 'business_application', legacyId: plan.legacyId, rowId: null,
          action: 'skipped(duplicate-open)', changed: [], businessId, ownerId,
          notes: ['open-application unique violation — kept the existing open application'],
        };
      }
      if (res.error) throw new Error(`business_applications.insert(${plan.legacyId}): ${res.error.message}`);
      rowId = res.data.id;
    }
    if (plan.isOpen && businessId) seenOpenBusinesses.add(businessId);
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from('business_applications').update(patch).eq('id', existing.id);
      if (error) throw new Error(`business_applications.update(${existing.id}): ${error.message}`);
    }
    if (plan.isOpen && businessId) seenOpenBusinesses.add(businessId);
  } else {
    action = 'unchanged';
    if (plan.isOpen && businessId) seenOpenBusinesses.add(businessId);
  }

  return {
    kind: 'business_application', legacyId: plan.legacyId, rowId, action, changed,
    ownerId, businessId, venueId, reviewerId, notes,
  };
}

/** Pre-flight. No side effects. */
export function analyzeBusinessApplications(list, ctx = {}) {
  const rows = Array.isArray(list) ? list : [];
  const unmappable = [];
  const remapped = [];
  const missingOwner = [];
  const missingVenue = [];
  const byId = new Map();
  const openByOwner = new Map();
  let mappable = 0;
  let open = 0;

  for (const src of rows) {
    const m = mapBusinessApplicationRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    if (m.isOpen) open += 1;
    if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
    if (ctx.authIdIndex && !ctx.authIdIndex.get(String(m.ownerLegacyId).toLowerCase())) {
      missingOwner.push({ legacyId: m.legacyId, ownerLegacyId: m.ownerLegacyId });
    } else if (m.isOpen) {
      const k = String(m.ownerLegacyId).toLowerCase();
      openByOwner.set(k, (openByOwner.get(k) ?? 0) + 1);
    }
    if (ctx.venueIds && m.venueLegacyId && !ctx.venueIds.has(String(m.venueLegacyId).toLowerCase())) {
      missingVenue.push({ legacyId: m.legacyId, venueLegacyId: m.venueLegacyId });
    }
  }

  return {
    version: BIZAPP_MIGRATION_VERSION,
    count: rows.length,
    mappable,
    open,
    unmappable,
    remapped,
    missingOwner,
    missingVenue,
    duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
    duplicateOpenOwners: [...openByOwner.entries()].filter(([, n]) => n > 1).map(([owner, count]) => ({ owner, count })),
  };
}
