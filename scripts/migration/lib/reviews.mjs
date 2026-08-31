/**
 * Phase 1 Step 10 — REVIEWS-domain migration.
 *
 * Prereqs: Step 5 (users/profiles), Step 7 (venues).
 *
 * Base44 `Review` = `{ user_id, user_name, venue_id, rating, text, status }`.
 * `public.reviews` (0009): `author_id` ← `user_id`, `body` ← `text`,
 * `user_name` has NO column (derived on read from `profiles.display_name`),
 * `rating` is `integer CHECK (1..5)`, `unique(venue_id, author_id) where
 * deleted_at is null`.
 *
 * It:
 *   - resolves `user_id` → `author_id` and `venue_id` against migrated ids;
 *     unresolved → `skipped(author-unresolved)` / `skipped(venue-unresolved)`,
 *     reported, never fabricated.
 *   - drops a review whose `rating` is not an integer 1–5 (`unmappable:
 *     bad-rating` — the value is NEVER silently rounded or clamped).
 *   - enforces `unique(venue_id, author_id)`: newest-first, first kept, rest
 *     `skipped(duplicate-review)` and reported.
 *   - preserves the Base44 UUID + `created_date` → `created_at` on INSERT.
 *     `updated_at` is trigger-managed. Value-idempotent; drift reported.
 *
 * PURE mapping below; the engine takes an admin client. Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const REVIEW_MIGRATION_VERSION = 'phase1-step10-reviews-v1';

// public.review_status
const STATUSES = new Set(['active', 'hidden']);

/** The `public.reviews` columns this migration owns (venue_id / author_id / id / timestamps excluded). */
export const REVIEW_COLUMNS = ['rating', 'body', 'status'];

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function instant(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? { iso: new Date(ms).toISOString(), ms } : null;
}
function instantEq(a, b) {
  const x = a == null || a === '' ? null : Date.parse(a);
  const y = b == null || b === '' ? null : Date.parse(b);
  return x === y;
}

/** Integer 1–5, else null (caller reports `bad-rating`). Never rounds. */
function exactRating(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

/** Map one Base44 Review record → the Supabase column values. Pure. */
export function mapReviewRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const authorLegacyId = src?.user_id != null ? String(src.user_id) : null;
  const venueLegacyId = src?.venue_id != null ? String(src.venue_id) : null;
  const rating = exactRating(src?.rating);

  if (!authorLegacyId) return { ok: false, reason: 'missing-author', legacyId };
  if (!venueLegacyId) return { ok: false, reason: 'missing-venue', legacyId };
  if (rating === null) return { ok: false, reason: `bad-rating:${src?.rating}`, legacyId };

  const keepUuid = isUuid(legacyId);
  const createdAt = instant(src?.created_date ?? src?.created_at);

  const row = {
    rating,
    body: str(src?.text) ?? str(src?.body),
    status: STATUSES.has(src?.status) ? src.status : 'active',
  };

  return {
    ok: true,
    legacyId,
    keepUuid,
    rowId: keepUuid ? legacyId.toLowerCase() : null,
    authorLegacyId,
    venueLegacyId,
    createdAt: createdAt ? createdAt.iso : null,
    createdMs: createdAt ? createdAt.ms : 0,
    row,
  };
}

export function newestFirst(plans) {
  return [...plans].sort((a, b) => (b.createdMs ?? 0) - (a.createdMs ?? 0));
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapReviewRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map, venueIds:Set, seenKeys:Set }} opts
 */
export async function migrateReviewOne(admin, plan, { apply, authIdIndex, venueIds, seenKeys }) {
  const notes = [];

  const authorId = authIdIndex.get(String(plan.authorLegacyId).toLowerCase()) ?? null;
  if (!authorId) {
    return {
      kind: 'review', legacyId: plan.legacyId, rowId: null, action: 'skipped(author-unresolved)',
      changed: [], notes: [`author ${plan.authorLegacyId} not migrated (run Step 5) — review NOT created`],
    };
  }
  const venueId = venueIds.has(String(plan.venueLegacyId).toLowerCase())
    ? String(plan.venueLegacyId).toLowerCase() : null;
  if (!venueId) {
    return {
      kind: 'review', legacyId: plan.legacyId, rowId: null, action: 'skipped(venue-unresolved)',
      changed: [], notes: [`venue ${plan.venueLegacyId} not migrated (run Step 7) — review NOT created`],
    };
  }

  const key = `${venueId}::${authorId}`;
  if (seenKeys.has(key)) {
    return {
      kind: 'review', legacyId: plan.legacyId, rowId: null, action: 'skipped(duplicate-review)',
      changed: [], notes: [`another review already migrated for (venue ${venueId}, author ${authorId})`],
    };
  }
  seenKeys.add(key);

  const target = { ...plan.row, venue_id: venueId, author_id: authorId };

  let existing = null;
  if (plan.rowId) {
    const { data, error } = await admin.from('reviews').select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`reviews.select(${plan.rowId}): ${error.message}`);
    existing = data;
  }
  if (!existing) {
    const { data, error } = await admin.from('reviews').select('*')
      .eq('venue_id', venueId).eq('author_id', authorId).is('deleted_at', null).maybeSingle();
    if (error) throw new Error(`reviews.select(key): ${error.message}`);
    existing = data;
    if (existing && !plan.rowId) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on (venue, author)`);
  }

  const changed = existing
    ? REVIEW_COLUMNS.filter((k) => !sameValue(existing[k], target[k]))
    : REVIEW_COLUMNS.slice();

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
      const { data, error } = await admin.from('reviews').insert(insert).select('id').single();
      if (error) throw new Error(`reviews.insert(key): ${error.message}`);
      rowId = data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from('reviews').update(patch).eq('id', existing.id);
      if (error) throw new Error(`reviews.update(${existing.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }

  return { kind: 'review', legacyId: plan.legacyId, rowId, action, changed, authorId, venueId, notes };
}

/** Pre-flight over a whole review export. No side effects. */
export function analyzeReviews(list, ctx = {}) {
  const rows = Array.isArray(list) ? list : [];
  const unmappable = [];
  const remapped = [];
  const missingAuthor = [];
  const missingVenue = [];
  const byId = new Map();
  const byKey = new Map();
  let mappable = 0;

  for (const src of rows) {
    const m = mapReviewRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);

    const authorId = ctx.authIdIndex?.get(String(m.authorLegacyId).toLowerCase());
    if (ctx.authIdIndex && !authorId) {
      missingAuthor.push({ legacyId: m.legacyId, authorLegacyId: m.authorLegacyId });
      continue;
    }
    const venueId = ctx.venueIds?.has(String(m.venueLegacyId).toLowerCase())
      ? String(m.venueLegacyId).toLowerCase() : null;
    if (ctx.venueIds && !venueId) {
      missingVenue.push({ legacyId: m.legacyId, venueLegacyId: m.venueLegacyId });
      continue;
    }
    if (authorId && venueId) {
      const key = `${venueId}::${authorId}`;
      byKey.set(key, (byKey.get(key) ?? 0) + 1);
    }
  }

  return {
    version: REVIEW_MIGRATION_VERSION,
    count: rows.length,
    mappable,
    unmappable,
    remapped,
    missingAuthor,
    missingVenue,
    duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
    duplicateReviews: [...byKey.entries()].filter(([, n]) => n > 1).map(([key, count]) => ({ key, count })),
  };
}
