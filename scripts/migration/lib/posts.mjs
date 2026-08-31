/**
 * Phase 1 Step 11 — POSTS-domain migration.
 *
 * Prereqs: Step 5 (users), Step 7 (venues), Step 8 (events).
 *
 * Base44 `Post` → `public.posts` (0009):
 *   - `user_id`     → `author_id`   (resolved via the Step-5 auth-id index)
 *   - `user_name`   → `author_name` (a real denormalised column)
 *   - `user_avatar` → `author_avatar`
 *   - `type` (photo|video|checkin) → `media_kind` (photo|video|none): checkin→none
 *   - `media_url`   → `media_path`  (a Base44 CDN URL — PRESERVED VERBATIM;
 *                                    Step 11 does NOT migrate storage)
 *   - `venue_id` / `event_id` resolved against migrated ids; unresolved → null
 *     + a loud note (the FK is `on delete set null` — a post without its venue
 *     is still a valid post). NEVER a fabricated venue/event.
 *   - `venue_name` / `event_name` are dropped (no columns — derived on read).
 *   - `likes_count` / `comments_count` migrated as a STATIC snapshot (no
 *     trigger keeps them live — same as `follower_count`).
 *
 * PURE mapping below; the engine takes an admin client. Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const POST_MIGRATION_VERSION = 'phase1-step11-posts-v1';

const POST_STATUS = new Set(['active', 'hidden', 'removed']);
const TYPE_TO_KIND = { photo: 'photo', video: 'video', checkin: 'none' };

/** `public.posts` columns this migration owns (author_id / venue_id / event_id / id / timestamps excluded). */
export const POST_COLUMNS = [
  'author_name', 'author_avatar', 'media_kind', 'media_path', 'caption',
  'artist_tags', 'status', 'likes_count', 'comments_count',
];

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function arr(v) { return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
function intNonNeg(v) { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; }
function instant(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? { iso: new Date(ms).toISOString(), ms } : null;
}
export function instantEq(a, b) {
  const x = a == null || a === '' ? null : Date.parse(a);
  const y = b == null || b === '' ? null : Date.parse(b);
  return x === y;
}

/** Map one Base44 Post record → the Supabase column values. Pure. */
export function mapPostRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const authorLegacyId = src?.user_id != null ? String(src.user_id) : null;
  if (!authorLegacyId) return { ok: false, reason: 'missing-user', legacyId };

  const notes = [];
  if (src?.venue_name != null) notes.push('venue_name dropped (no column — derived on read)');
  if (src?.event_name != null) notes.push('event_name dropped (no column — derived on read)');

  const keepUuid = isUuid(legacyId);
  const createdAt = instant(src?.created_date ?? src?.created_at);

  const row = {
    author_name: str(src?.user_name) ?? str(src?.author_name),
    author_avatar: str(src?.user_avatar) ?? str(src?.author_avatar),
    media_kind: TYPE_TO_KIND[src?.type] ?? 'photo',
    media_path: str(src?.media_url) ?? str(src?.media_path), // Base44 CDN URL preserved
    caption: str(src?.caption),
    artist_tags: arr(src?.artist_tags),
    status: POST_STATUS.has(src?.status) ? src.status : 'active',
    likes_count: intNonNeg(src?.likes_count),
    comments_count: intNonNeg(src?.comments_count),
  };

  return {
    ok: true,
    legacyId,
    keepUuid,
    rowId: keepUuid ? legacyId.toLowerCase() : null,
    authorLegacyId,
    venueLegacyId: src?.venue_id != null ? String(src.venue_id) : null,
    eventLegacyId: src?.event_id != null ? String(src.event_id) : null,
    createdAt: createdAt ? createdAt.iso : null,
    createdMs: createdAt ? createdAt.ms : 0,
    row,
    notes,
  };
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapPostRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map, venueIds:Set, eventIds:Set }} opts
 */
export async function migratePostOne(admin, plan, { apply, authIdIndex, venueIds, eventIds }) {
  const notes = [...plan.notes];

  const authorId = authIdIndex.get(String(plan.authorLegacyId).toLowerCase()) ?? null;
  if (!authorId) {
    return {
      kind: 'post', legacyId: plan.legacyId, rowId: null, action: 'skipped(author-unresolved)',
      changed: [], notes: [`author ${plan.authorLegacyId} not migrated (run Step 5) — post NOT created`],
    };
  }

  let venueId = null;
  if (plan.venueLegacyId) {
    venueId = venueIds.has(String(plan.venueLegacyId).toLowerCase())
      ? String(plan.venueLegacyId).toLowerCase() : null;
    if (!venueId) notes.push(`venue ${plan.venueLegacyId} not migrated — venue_id null`);
  }
  let eventId = null;
  if (plan.eventLegacyId) {
    eventId = eventIds.has(String(plan.eventLegacyId).toLowerCase())
      ? String(plan.eventLegacyId).toLowerCase() : null;
    if (!eventId) notes.push(`event ${plan.eventLegacyId} not migrated — event_id null`);
  }

  const target = { ...plan.row, author_id: authorId, venue_id: venueId, event_id: eventId };
  const cols = [...POST_COLUMNS, 'venue_id', 'event_id'];

  let existing = null;
  if (plan.rowId) {
    const { data, error } = await admin.from('posts').select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`posts.select(${plan.rowId}): ${error.message}`);
    existing = data;
  }
  if (!existing) {
    let q = admin.from('posts').select('*').eq('author_id', authorId);
    q = target.caption == null ? q.is('caption', null) : q.eq('caption', target.caption);
    if (plan.createdAt) q = q.eq('created_at', plan.createdAt);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw new Error(`posts.select(fallback): ${error.message}`);
    existing = data;
    if (existing && !plan.rowId) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on (author, caption, created_at)`);
  }

  const changed = existing
    ? cols.filter((k) => !sameValue(existing[k], target[k]))
    : cols.slice();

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
      const { data, error } = await admin.from('posts').insert(insert).select('id').single();
      if (error) throw new Error(`posts.insert(${plan.legacyId}): ${error.message}`);
      rowId = data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from('posts').update(patch).eq('id', existing.id);
      if (error) throw new Error(`posts.update(${existing.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }

  return { kind: 'post', legacyId: plan.legacyId, rowId, action, changed, authorId, venueId, eventId, notes };
}

/** Pre-flight over a whole post export. No side effects. */
export function analyzePosts(list, ctx = {}) {
  const rows = Array.isArray(list) ? list : [];
  const unmappable = [];
  const remapped = [];
  const missingAuthor = [];
  const missingParent = [];
  const byId = new Map();
  let mappable = 0;

  for (const src of rows) {
    const m = mapPostRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
    if (ctx.authIdIndex && !ctx.authIdIndex.get(String(m.authorLegacyId).toLowerCase())) {
      missingAuthor.push({ legacyId: m.legacyId, authorLegacyId: m.authorLegacyId });
    }
    if (ctx.venueIds && m.venueLegacyId && !ctx.venueIds.has(String(m.venueLegacyId).toLowerCase())) {
      missingParent.push({ legacyId: m.legacyId, kind: 'venue', ref: m.venueLegacyId });
    }
    if (ctx.eventIds && m.eventLegacyId && !ctx.eventIds.has(String(m.eventLegacyId).toLowerCase())) {
      missingParent.push({ legacyId: m.legacyId, kind: 'event', ref: m.eventLegacyId });
    }
  }

  return {
    version: POST_MIGRATION_VERSION,
    count: rows.length,
    mappable,
    unmappable,
    remapped,
    missingAuthor,
    missingParent,
    duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
  };
}

/** Every migrated post id (lower-cased), as a Set. */
export async function loadPostIds(admin) {
  const ids = new Set();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from('posts').select('id').range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) ids.add(String(r.id).toLowerCase());
    if (!data || data.length < 1000) break;
  }
  return ids;
}
