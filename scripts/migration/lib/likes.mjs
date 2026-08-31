/**
 * Phase 1 Step 11 — LIKES-domain migration.
 *
 * Prereqs: Step 5 (users), Step 11 posts (likes.post_id → posts).
 *
 * Likes are part of the `posts` domain seam (not a separate service). Base44
 * `Like` = `{ id, user_id, post_id }`; `public.likes` has NO `id` — the PK is
 * the composite `(post_id, user_id)`, which IS the like uniqueness.
 *
 * It:
 *   - resolves `user_id` and `post_id` against migrated ids; unresolved →
 *     `skipped(user-unresolved)` / `skipped(post-unresolved)`, reported.
 *   - dedupes on `(post_id, user_id)`: the first row per pair is migrated, the
 *     rest are `skipped(duplicate-like)` and reported.
 *   - preserves `created_date` → `created_at` on INSERT. A like either exists or
 *     does not — nothing to update, so a re-run is `unchanged`.
 *
 * PURE mapping below; the engine takes an admin client. Server-only Node CLI.
 */

export const LIKE_MIGRATION_VERSION = 'phase1-step11-likes-v1';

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

/** Map one Base44 Like record → the intent. Pure. */
export function mapLikeRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const userLegacyId = src?.user_id != null ? String(src.user_id) : null;
  const postLegacyId = src?.post_id != null ? String(src.post_id) : null;
  if (!userLegacyId) return { ok: false, reason: 'missing-user', legacyId };
  if (!postLegacyId) return { ok: false, reason: 'missing-post', legacyId };

  const createdAt = instant(src?.created_date ?? src?.created_at);
  return {
    ok: true,
    legacyId,
    userLegacyId,
    postLegacyId,
    createdAt: createdAt ? createdAt.iso : null,
    createdMs: createdAt ? createdAt.ms : 0,
  };
}

/** Newest-first so the dedup engine keeps the newest row per (post, user). */
export function newestFirst(plans) {
  return [...plans].sort((a, b) => (b.createdMs ?? 0) - (a.createdMs ?? 0));
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapLikeRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map, postIds:Set, seenKeys:Set }} opts
 */
export async function migrateLikeOne(admin, plan, { apply, authIdIndex, postIds, seenKeys }) {
  const notes = [];

  const userId = authIdIndex.get(String(plan.userLegacyId).toLowerCase()) ?? null;
  if (!userId) {
    return {
      kind: 'like', legacyId: plan.legacyId, rowId: null, action: 'skipped(user-unresolved)',
      changed: [], notes: [`user ${plan.userLegacyId} not migrated (run Step 5) — like NOT created`],
    };
  }
  const postId = postIds.has(String(plan.postLegacyId).toLowerCase())
    ? String(plan.postLegacyId).toLowerCase() : null;
  if (!postId) {
    return {
      kind: 'like', legacyId: plan.legacyId, rowId: null, action: 'skipped(post-unresolved)',
      changed: [], notes: [`post ${plan.postLegacyId} not migrated — like NOT created`],
    };
  }

  const key = `${postId}::${userId}`;
  if (seenKeys.has(key)) {
    return {
      kind: 'like', legacyId: plan.legacyId, rowId: null, action: 'skipped(duplicate-like)',
      changed: [], notes: [`another like already migrated for (post ${postId}, user ${userId})`],
    };
  }
  seenKeys.add(key);

  const { data: existing, error: selErr } = await admin.from('likes').select('*')
    .eq('post_id', postId).eq('user_id', userId).maybeSingle();
  if (selErr) throw new Error(`likes.select(key): ${selErr.message}`);

  if (existing && plan.createdAt && !instantEq(existing.created_at, plan.createdAt)) {
    notes.push(`created_at drift: db ${existing.created_at} vs export ${plan.createdAt} (left as-is)`);
  }

  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { post_id: postId, user_id: userId };
      if (plan.createdAt) insert.created_at = plan.createdAt;
      const { error } = await admin.from('likes').insert(insert);
      if (error) throw new Error(`likes.insert(key): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }

  return { kind: 'like', legacyId: plan.legacyId, rowId: `${postId}:${userId}`, action, changed: [], userId, postId, notes };
}

/** Pre-flight. No side effects. */
export function analyzeLikes(list, ctx = {}) {
  const rows = Array.isArray(list) ? list : [];
  const unmappable = [];
  const missingUser = [];
  const missingPost = [];
  const byKey = new Map();
  let mappable = 0;

  for (const src of rows) {
    const m = mapLikeRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    const userId = ctx.authIdIndex?.get(String(m.userLegacyId).toLowerCase());
    if (ctx.authIdIndex && !userId) {
      missingUser.push({ legacyId: m.legacyId, userLegacyId: m.userLegacyId });
      continue;
    }
    const has = ctx.postIds?.has(String(m.postLegacyId).toLowerCase());
    if (ctx.postIds && !has) {
      missingPost.push({ legacyId: m.legacyId, postLegacyId: m.postLegacyId });
      continue;
    }
    if (userId && has) {
      const key = `${String(m.postLegacyId).toLowerCase()}::${userId}`;
      byKey.set(key, (byKey.get(key) ?? 0) + 1);
    }
  }

  return {
    version: LIKE_MIGRATION_VERSION,
    count: rows.length,
    mappable,
    unmappable,
    missingUser,
    missingPost,
    duplicateLikes: [...byKey.entries()].filter(([, n]) => n > 1).map(([key, count]) => ({ key, count })),
  };
}
