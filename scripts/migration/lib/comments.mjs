/**
 * Phase 1 Step 11 — COMMENTS-domain migration.
 *
 * Prereqs: Step 5 (users), Step 11 posts (comments.post_id → posts).
 *
 * Base44 `Comment` → `public.comments` (0009):
 *   - `user_id` → `author_id`, `text` → `body`
 *   - `user_name` / `user_avatar` dropped (no columns — derived on read)
 *   - `post_id` resolved against migrated posts; unresolved →
 *     `skipped(post-unresolved)`, reported, never fabricated.
 *   - `status` (active|removed) 1:1
 *   - `created_date` → `created_at` preserved on INSERT
 *
 * PURE mapping below; the engine takes an admin client. Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';
import { instantEq } from './posts.mjs';

export const COMMENT_MIGRATION_VERSION = 'phase1-step11-comments-v1';

const COMMENT_STATUS = new Set(['active', 'removed']);

/** `public.comments` columns this migration owns. */
export const COMMENT_COLUMNS = ['body', 'status'];

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function instant(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? { iso: new Date(ms).toISOString(), ms } : null;
}

/** Map one Base44 Comment record → the Supabase column values. Pure. */
export function mapCommentRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const authorLegacyId = src?.user_id != null ? String(src.user_id) : null;
  const postLegacyId = src?.post_id != null ? String(src.post_id) : null;
  const body = str(src?.text) ?? str(src?.body);

  if (!postLegacyId) return { ok: false, reason: 'missing-post', legacyId };
  if (!authorLegacyId) return { ok: false, reason: 'missing-user', legacyId };
  if (!body) return { ok: false, reason: 'missing-text', legacyId };

  const keepUuid = isUuid(legacyId);
  const createdAt = instant(src?.created_date ?? src?.created_at);

  return {
    ok: true,
    legacyId,
    keepUuid,
    rowId: keepUuid ? legacyId.toLowerCase() : null,
    authorLegacyId,
    postLegacyId,
    row: { body, status: COMMENT_STATUS.has(src?.status) ? src.status : 'active' },
    createdAt: createdAt ? createdAt.iso : null,
    createdMs: createdAt ? createdAt.ms : 0,
  };
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapCommentRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map, postIds:Set }} opts
 */
export async function migrateCommentOne(admin, plan, { apply, authIdIndex, postIds }) {
  const notes = [];

  const authorId = authIdIndex.get(String(plan.authorLegacyId).toLowerCase()) ?? null;
  if (!authorId) {
    return {
      kind: 'comment', legacyId: plan.legacyId, rowId: null, action: 'skipped(author-unresolved)',
      changed: [], notes: [`author ${plan.authorLegacyId} not migrated (run Step 5) — comment NOT created`],
    };
  }
  const postId = postIds.has(String(plan.postLegacyId).toLowerCase())
    ? String(plan.postLegacyId).toLowerCase() : null;
  if (!postId) {
    return {
      kind: 'comment', legacyId: plan.legacyId, rowId: null, action: 'skipped(post-unresolved)',
      changed: [], notes: [`post ${plan.postLegacyId} not migrated — comment NOT created`],
    };
  }

  const target = { ...plan.row, post_id: postId, author_id: authorId };

  let existing = null;
  if (plan.rowId) {
    const { data, error } = await admin.from('comments').select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`comments.select(${plan.rowId}): ${error.message}`);
    existing = data;
  }
  if (!existing) {
    let q = admin.from('comments').select('*')
      .eq('post_id', postId).eq('author_id', authorId).eq('body', target.body);
    if (plan.createdAt) q = q.eq('created_at', plan.createdAt);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw new Error(`comments.select(fallback): ${error.message}`);
    existing = data;
    if (existing && !plan.rowId) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on (post, author, body, created_at)`);
  }

  const changed = existing
    ? COMMENT_COLUMNS.filter((k) => !sameValue(existing[k], target[k]))
    : COMMENT_COLUMNS.slice();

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
      const { data, error } = await admin.from('comments').insert(insert).select('id').single();
      if (error) throw new Error(`comments.insert(${plan.legacyId}): ${error.message}`);
      rowId = data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from('comments').update(patch).eq('id', existing.id);
      if (error) throw new Error(`comments.update(${existing.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }

  return { kind: 'comment', legacyId: plan.legacyId, rowId, action, changed, authorId, postId, notes };
}

/** Pre-flight. No side effects. */
export function analyzeComments(list, ctx = {}) {
  const rows = Array.isArray(list) ? list : [];
  const unmappable = [];
  const remapped = [];
  const missingAuthor = [];
  const missingPost = [];
  const byId = new Map();
  let mappable = 0;

  for (const src of rows) {
    const m = mapCommentRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
    if (ctx.authIdIndex && !ctx.authIdIndex.get(String(m.authorLegacyId).toLowerCase())) {
      missingAuthor.push({ legacyId: m.legacyId, authorLegacyId: m.authorLegacyId });
    }
    if (ctx.postIds && !ctx.postIds.has(String(m.postLegacyId).toLowerCase())) {
      missingPost.push({ legacyId: m.legacyId, postLegacyId: m.postLegacyId });
    }
  }

  return {
    version: COMMENT_MIGRATION_VERSION,
    count: rows.length,
    mappable,
    unmappable,
    remapped,
    missingAuthor,
    missingPost,
    duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
  };
}
