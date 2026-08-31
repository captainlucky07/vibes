/**
 * Phase 1 Step 13 — STORAGE (media) migration + shared media-value classification.
 *
 * Base44 stored public media as CDN URLs (`media.base44.com`,
 * `static.wixstatic.com`) directly in the entity fields. Steps 7–12 copied those
 * URLs verbatim into the Supabase `*_path` / `photos[]` / `media_path` /
 * `author_avatar` columns. This module downloads each such URL, uploads the bytes
 * to the `media` bucket, and rewrites the column to the bucket-prefixed object
 * path (`media/{domain}/{entity_id}/{uuid}.{ext}`).
 *
 * The DB stores the PATH; the domain providers resolve it to a public URL on
 * read (`src/services/storage/supabase.ts` `toPublicUrl`).
 *
 * PURE classification below is also imported by `reconcile-venues.mjs` /
 * `reconcile-events.mjs` so a migrated media column is not reported as a
 * source↔target mismatch. Server-only Node.
 */

export const STORAGE_MIGRATION_VERSION = 'phase1-step13-storage-v1';

export const MEDIA_BUCKET = 'media';

/** Hosts whose objects Step 13 downloads + rehomes. */
export const BASE44_MEDIA_HOSTS = new Set(['media.base44.com', 'static.wixstatic.com']);

const EXT_FROM_MIME = {
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'application/pdf': 'pdf',
};
const ALLOWED_EXT = new Set(Object.values(EXT_FROM_MIME).concat(['jpeg']));

export function isHttpUrl(v) {
  return typeof v === 'string' && /^https?:\/\//i.test(v.trim());
}

/** A bare `bucket/rest/of/path` (no scheme). */
export function isStoragePath(v) {
  return typeof v === 'string'
    && v.trim().length > 2
    && !/^https?:\/\//i.test(v.trim())
    && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+$/.test(v.trim());
}

function hostOf(u) {
  try { return new URL(u).hostname.toLowerCase(); } catch { return null; }
}

function isBase44MediaHost(host) {
  if (!host) return false;
  if (BASE44_MEDIA_HOSTS.has(host)) return true;
  return host.endsWith('.base44.com') || host.endsWith('.wixstatic.com');
}

/**
 * Classify one stored media value.
 * @returns {{ kind: 'empty' | 'path' | 'external' | 'malformed' | 'base44', value?: string }}
 */
export function classifyMediaValue(v) {
  if (typeof v !== 'string' || !v.trim()) return { kind: 'empty' };
  const s = v.trim();
  if (/^https?:\/\//i.test(s)) {
    const host = hostOf(s);
    if (host === null) return { kind: 'malformed', value: s };
    return isBase44MediaHost(host) ? { kind: 'base44', value: s } : { kind: 'external', value: s };
  }
  if (isStoragePath(s)) return { kind: 'path', value: s };
  return { kind: 'malformed', value: s };
}

/**
 * Reconcile helper: true when the Base44 export value is a URL we would migrate
 * and the Supabase value is now a Storage path — i.e. Step 13 moved it, and
 * `reconcile-storage.mjs` (not the domain reconciler) owns verifying it.
 */
export function mediaMovedToStorage(base44Value, supabaseValue) {
  if (!isHttpUrl(base44Value)) return false;
  const host = hostOf(String(base44Value).trim());
  if (!isBase44MediaHost(host)) return false;
  return isStoragePath(supabaseValue);
}

/** Element-wise `mediaMovedToStorage` for `photos[]`-style arrays. */
export function mediaArrayMovedToStorage(base44Arr, supabaseArr) {
  const a = Array.isArray(base44Arr) ? base44Arr : [];
  const b = Array.isArray(supabaseArr) ? supabaseArr : [];
  if (a.length === 0 || a.length !== b.length) return false;
  return a.every((v, i) => mediaMovedToStorage(v, b[i]));
}

function randomId() {
  return (globalThis.crypto?.randomUUID?.())
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function extFromUrl(u) {
  try {
    const m = /\.([A-Za-z0-9]{1,8})(?:$|\?|#)/.exec(new URL(u).pathname);
    if (m && ALLOWED_EXT.has(m[1].toLowerCase())) {
      return m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
    }
  } catch { /* fall through */ }
  return null;
}

/**
 * The bucket-prefixed destination path for a migrated object.
 * `media/{domain}/{entityId}/{uuid}.{ext}`
 */
export function destinationPath(domain, entityId, ext) {
  const safeExt = ALLOWED_EXT.has(ext) ? (ext === 'jpeg' ? 'jpg' : ext) : 'bin';
  return `${MEDIA_BUCKET}/${domain}/${entityId}/${randomId()}.${safeExt}`;
}

/**
 * Migrate ONE media value.
 *
 * @param {object} admin       service-role client
 * @param {object} opts
 * @param {string} opts.value  the current stored value
 * @param {string} opts.domain path domain segment ('venues', 'avatars', …)
 * @param {string} opts.entityId owning row id
 * @param {boolean} opts.apply
 * @param {(url:string)=>Promise<Response>} [opts.fetchImpl]
 * @returns {Promise<{ action: string, newValue: string, note?: string }>}
 *   action ∈ migrated | would-migrate | skip(path) | skip(empty) |
 *            skip(external) | skip(malformed) | skip(unreachable) | error
 */
export async function migrateMediaValue(admin, { value, domain, entityId, apply, fetchImpl }) {
  const c = classifyMediaValue(value);
  if (c.kind === 'empty') return { action: 'skip(empty)', newValue: value };
  if (c.kind === 'path') return { action: 'skip(path)', newValue: value };
  if (c.kind === 'external') return { action: 'skip(external)', newValue: value, note: `external URL left as-is (${c.value})` };
  if (c.kind === 'malformed') return { action: 'skip(malformed)', newValue: value, note: `unrecognised value left as-is` };

  // c.kind === 'base44' — download + rehome
  const doFetch = fetchImpl ?? globalThis.fetch;
  let res;
  try {
    res = await doFetch(c.value);
  } catch (e) {
    return { action: 'skip(unreachable)', newValue: value, note: `fetch failed: ${e.message}` };
  }
  if (!res || !res.ok) {
    return { action: 'skip(unreachable)', newValue: value, note: `HTTP ${res ? res.status : '?'} — left as-is` };
  }

  const contentType = (res.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const ext = extFromUrl(c.value) ?? EXT_FROM_MIME[contentType] ?? 'bin';
  const dest = destinationPath(domain, entityId, ext);
  const objectName = dest.slice(MEDIA_BUCKET.length + 1);

  if (!apply) return { action: 'would-migrate', newValue: dest };

  const bytes = new Uint8Array(await res.arrayBuffer());
  const up = await admin.storage.from(MEDIA_BUCKET).upload(objectName, bytes, {
    contentType: contentType || undefined,
    upsert: true,
  });
  if (up.error) return { action: 'error', newValue: value, note: `upload failed: ${up.error.message}` };

  return { action: 'migrated', newValue: dest };
}

/** The tables + columns Step 13 migrates. `deletedCol` rows are skipped. */
export const SOURCE_SPEC = [
  { table: 'profiles',          domain: 'avatars',   deletedCol: 'deleted_at', cols: ['avatar_path'],               arrayCols: [] },
  { table: 'venues',            domain: 'venues',    deletedCol: 'deleted_at', cols: ['logo_path', 'cover_path'],    arrayCols: ['photos'] },
  { table: 'events',            domain: 'events',    deletedCol: 'deleted_at', cols: ['flyer_path'],                 arrayCols: ['photos'] },
  { table: 'artists',           domain: 'artists',   deletedCol: null,         cols: ['photo_path', 'cover_path'],   arrayCols: [] },
  { table: 'promoter_profiles', domain: 'promoters', deletedCol: null,         cols: ['photo_path'],                 arrayCols: [] },
  { table: 'staff_profiles',    domain: 'staff',     deletedCol: null,         cols: ['photo_path'],                 arrayCols: [] },
  { table: 'posts',             domain: 'posts',     deletedCol: 'deleted_at', cols: ['media_path', 'author_avatar'], arrayCols: [] },
];

/**
 * Migrate every media column of one row per {@link SOURCE_SPEC} entry.
 * Returns per-column results + the patch to apply (may be empty).
 */
export async function migrateRow(admin, spec, row, { apply, fetchImpl }) {
  const results = [];
  const patch = {};

  for (const col of spec.cols) {
    const r = await migrateMediaValue(admin, {
      value: row[col], domain: spec.domain, entityId: row.id, apply, fetchImpl,
    });
    results.push({ col, ...r });
    if ((r.action === 'migrated' || r.action === 'would-migrate') && r.newValue !== row[col]) {
      patch[col] = r.newValue;
    }
  }

  for (const col of spec.arrayCols) {
    const arr = Array.isArray(row[col]) ? row[col] : [];
    if (arr.length === 0) continue;
    const out = [...arr];
    let touched = false;
    for (let i = 0; i < arr.length; i += 1) {
      const r = await migrateMediaValue(admin, {
        value: arr[i], domain: spec.domain, entityId: row.id, apply, fetchImpl,
      });
      results.push({ col: `${col}[${i}]`, ...r });
      if ((r.action === 'migrated' || r.action === 'would-migrate') && r.newValue !== arr[i]) {
        out[i] = r.newValue; // failed elements keep their original value; order preserved
        touched = true;
      }
    }
    if (touched) patch[col] = out;
  }

  return { results, patch };
}
