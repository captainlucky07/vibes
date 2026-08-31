/**
 * Phase 1 Step 10 — FOLLOWS-domain migration.
 *
 * Prereqs: Step 5 (users/profiles), Step 7 (venues), Step 8 (events),
 * Step 9 (artists).
 *
 * Base44 `Follow` is `{ follower_id, target_type, target_id }` with an untyped
 * `target_id`. `public.follows` (0009) replaces it with four real FK columns
 * (`venue_id` / `artist_id` / `event_id` / `target_user_id`), a `CHECK` that
 * exactly one matches `target_type`, and a `target_id` column
 * `generated always as (coalesce(...)) stored`.
 *
 * It:
 *   - resolves `follower_id` via the Step-5 auth-id index; unresolved →
 *     `skipped(follower-unresolved)`, reported, never fabricated.
 *   - resolves `target_id` against the MIGRATED set for its `target_type`
 *     (venue ids / event ids / artist ids / auth ids). Unresolved →
 *     `skipped(target-unresolved)`, reported.
 *   - enforces `unique(follower_id, target_type, target_id)`: rows are
 *     processed newest-first, the first per key is migrated, the rest are
 *     `skipped(duplicate-follow)` and reported.
 *   - preserves the Base44 UUID as the primary key (generates + reports a remap
 *     otherwise). Preserves `created_date` → `created_at` on INSERT. A follow
 *     row is immutable, so a re-run is `unchanged`.
 *
 * PURE mapping below; the engine takes an admin client. Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';

export const FOLLOW_MIGRATION_VERSION = 'phase1-step10-follows-v1';

// public.follow_target
const TARGET_TYPES = new Set(['venue', 'artist', 'event', 'user']);
const TARGET_COLUMN = {
  venue: 'venue_id', artist: 'artist_id', event: 'event_id', user: 'target_user_id',
};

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

/** Map one Base44 Follow record → the intent. Pure. */
export function mapFollowRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const followerLegacyId = src?.follower_id != null ? String(src.follower_id) : null;
  const targetType = typeof src?.target_type === 'string' ? src.target_type : null;
  const targetLegacyId = src?.target_id != null ? String(src.target_id) : null;

  if (!followerLegacyId) return { ok: false, reason: 'missing-follower', legacyId };
  if (!targetType || !TARGET_TYPES.has(targetType)) {
    return { ok: false, reason: `bad-target_type:${targetType ?? 'none'}`, legacyId };
  }
  if (!targetLegacyId) return { ok: false, reason: 'missing-target', legacyId };

  const keepUuid = isUuid(legacyId);
  const createdAt = instant(src?.created_date ?? src?.created_at);

  return {
    ok: true,
    legacyId,
    keepUuid,
    rowId: keepUuid ? legacyId.toLowerCase() : null,
    followerLegacyId,
    targetType,
    targetColumn: TARGET_COLUMN[targetType],
    targetLegacyId,
    createdAt: createdAt ? createdAt.iso : null,
    createdMs: createdAt ? createdAt.ms : 0,
  };
}

/** Newest-first so the dedup engine keeps the newest row per key. */
export function newestFirst(plans) {
  return [...plans].sort((a, b) => (b.createdMs ?? 0) - (a.createdMs ?? 0));
}

/** Resolve a follow target to a migrated id for its type, or null. */
export function resolveTarget(plan, { venueIds, eventIds, artistIds, authIdIndex }) {
  const raw = String(plan.targetLegacyId).toLowerCase();
  switch (plan.targetType) {
    case 'venue':  return venueIds?.has(raw) ? raw : null;
    case 'event':  return eventIds?.has(raw) ? raw : null;
    case 'artist': return artistIds?.get(raw) ?? null;
    case 'user':   return authIdIndex?.get(raw) ?? null;
    default:       return null;
  }
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapFollowRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map, venueIds:Set, eventIds:Set, artistIds:Map, seenKeys:Set }} opts
 */
export async function migrateFollowOne(admin, plan, opts) {
  const { apply, authIdIndex, seenKeys } = opts;
  const notes = [];

  const followerId = authIdIndex.get(String(plan.followerLegacyId).toLowerCase()) ?? null;
  if (!followerId) {
    return {
      kind: 'follow', legacyId: plan.legacyId, rowId: null, action: 'skipped(follower-unresolved)',
      changed: [], notes: [`follower ${plan.followerLegacyId} not migrated (run Step 5) — follow NOT created`],
    };
  }

  const targetId = resolveTarget(plan, opts);
  if (!targetId) {
    return {
      kind: 'follow', legacyId: plan.legacyId, rowId: null, action: 'skipped(target-unresolved)',
      changed: [], notes: [`${plan.targetType} ${plan.targetLegacyId} not migrated — follow NOT created`],
    };
  }

  const key = `${followerId}::${plan.targetType}::${targetId}`;
  if (seenKeys.has(key)) {
    return {
      kind: 'follow', legacyId: plan.legacyId, rowId: null, action: 'skipped(duplicate-follow)',
      changed: [], notes: [`another follow already migrated for (${followerId}, ${plan.targetType}, ${targetId})`],
    };
  }
  seenKeys.add(key);

  // locate: by preserved id, else by (follower, type, target)
  let existing = null;
  if (plan.rowId) {
    const { data, error } = await admin.from('follows').select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`follows.select(${plan.rowId}): ${error.message}`);
    existing = data;
  }
  if (!existing) {
    const { data, error } = await admin.from('follows').select('*')
      .eq('follower_id', followerId).eq('target_type', plan.targetType).eq('target_id', targetId)
      .maybeSingle();
    if (error) throw new Error(`follows.select(key): ${error.message}`);
    existing = data;
    if (existing && !plan.rowId) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on (follower, type, target)`);
  }

  if (existing && plan.createdAt && !instantEq(existing.created_at, plan.createdAt)) {
    notes.push(`created_at drift: db ${existing.created_at} vs export ${plan.createdAt} (left as-is)`);
  }

  let rowId = existing?.id ?? plan.rowId ?? null;
  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = {
        follower_id: followerId,
        target_type: plan.targetType,
        [plan.targetColumn]: targetId,
      };
      if (plan.rowId) insert.id = plan.rowId;
      if (plan.createdAt) insert.created_at = plan.createdAt;
      const { data, error } = await admin.from('follows').insert(insert).select('id').single();
      if (error) throw new Error(`follows.insert(key): ${error.message}`);
      rowId = data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else {
    action = 'unchanged'; // follows are immutable
  }

  return {
    kind: 'follow', legacyId: plan.legacyId, rowId, action, changed: [],
    followerId, targetType: plan.targetType, targetId, notes,
  };
}

/** Pre-flight over a whole follow export. No side effects. */
export function analyzeFollows(list, ctx = {}) {
  const rows = Array.isArray(list) ? list : [];
  const unmappable = [];
  const remapped = [];
  const missingFollower = [];
  const missingTarget = [];
  const byId = new Map();
  const byKey = new Map();
  let mappable = 0;

  for (const src of rows) {
    const m = mapFollowRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);

    const followerId = ctx.authIdIndex?.get(String(m.followerLegacyId).toLowerCase());
    if (ctx.authIdIndex && !followerId) {
      missingFollower.push({ legacyId: m.legacyId, followerLegacyId: m.followerLegacyId });
      continue;
    }
    const targetId = resolveTarget(m, ctx);
    if ((ctx.venueIds || ctx.eventIds || ctx.artistIds || ctx.authIdIndex) && !targetId) {
      missingTarget.push({ legacyId: m.legacyId, targetType: m.targetType, targetLegacyId: m.targetLegacyId });
      continue;
    }
    if (followerId && targetId) {
      const key = `${followerId}::${m.targetType}::${targetId}`;
      byKey.set(key, (byKey.get(key) ?? 0) + 1);
    }
  }

  return {
    version: FOLLOW_MIGRATION_VERSION,
    count: rows.length,
    mappable,
    unmappable,
    remapped,
    missingFollower,
    missingTarget,
    duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
    duplicateFollows: [...byKey.entries()].filter(([, n]) => n > 1).map(([key, count]) => ({ key, count })),
  };
}
