/**
 * Supabase Storage provider (Phase 1 Step 13). Selected only when
 * `VITE_BACKEND_storage=supabase` (staging). Production keeps the flag unset and
 * stays on Base44; `storage/base44.ts` is unchanged.
 *
 * BUCKETS (migration 0018):
 *   - `uploads`      PUBLIC  — every client upload. Path `{uid}/{uuid}.{ext}`;
 *                              a signed-in user may only write under their own
 *                              uid folder (RLS). `uploadFile()` targets this.
 *   - `media`        PUBLIC  — output of the storage migration only (service
 *                              role); the browser never writes here.
 *   - `verification` PRIVATE — client private documents. Path `{uid}/{uuid}.{ext}`;
 *                              reads are brokered by the admin-only
 *                              `viewVerificationDoc` Edge Function.
 *
 * TRANSLATION BOUNDARY — the DB stores object PATHS, never URLs. The domain
 * providers call:
 *   - `toPublicUrl(value)`   on read  — path → public URL
 *   - `toStoragePath(value)` on write — Supabase public URL → path
 * A `http(s)://` value (legacy Base44 CDN URL, or any external URL) is returned
 * unchanged by both, so existing media keeps working and migration is
 * incremental.
 *
 * The browser only ever holds the anon key + the user's session. No secret,
 * no service-role key, no DB URL is referenced here.
 */
import { getSupabase } from '../_supabase';
import type { PublicUploadResult, PrivateUploadResult } from './types';

/** Marker in every Supabase public object URL, host-independent (portable across local/staging/prod). */
const PUBLIC_MARKER = '/storage/v1/object/public/';

export const UPLOADS_BUCKET = 'uploads';
export const MEDIA_BUCKET = 'media';
export const VERIFICATION_BUCKET = 'verification';

const isHttp = (v: string): boolean => /^https?:\/\//i.test(v);

/** A safe file extension from a File (name first, then MIME), lower-cased, no dot. */
function extensionFor(file: File): string {
  const fromName = /\.([A-Za-z0-9]{1,8})$/.exec(file.name ?? '');
  if (fromName) return fromName[1].toLowerCase();
  const fromType = /\/([A-Za-z0-9.+-]+)$/.exec(file.type ?? '');
  if (fromType) {
    const t = fromType[1].toLowerCase();
    if (t === 'jpeg') return 'jpg';
    if (t === 'quicktime') return 'mov';
    return t.replace(/[^a-z0-9]/g, '') || 'bin';
  }
  return 'bin';
}

function randomId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

async function sessionUserId(): Promise<string> {
  const { data, error } = await getSupabase().auth.getUser();
  if (error || !data.user?.id) throw new Error('storage: not signed in');
  return data.user.id;
}

/* -------------------------------------------------------------------------- */
/*  path ⇄ URL translation (pure — imported by the domain providers)          */
/* -------------------------------------------------------------------------- */

/**
 * A stored value → a directly-usable URL.
 *   - `http(s)://…`         → returned unchanged (legacy Base44 CDN / external)
 *   - `bucket/rest/of/path` → the Supabase public URL for that object
 *   - empty / non-string    → `undefined`
 */
export function toPublicUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  if (isHttp(value)) return value;
  const slash = value.indexOf('/');
  if (slash <= 0) return value; // no bucket prefix — cannot resolve, pass through
  const bucket = value.slice(0, slash);
  const objectPath = value.slice(slash + 1);
  if (!objectPath) return value;
  return getSupabase().storage.from(bucket).getPublicUrl(objectPath).data.publicUrl;
}

/** `toPublicUrl` over an array, preserving order and length. */
export function toPublicUrlList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((v) => toPublicUrl(v) ?? (typeof v === 'string' ? v : '')).filter((v) => v !== '');
}

/**
 * An incoming write value → what to store.
 *   - a Supabase public URL (`…/storage/v1/object/public/bucket/path`) → `bucket/path`
 *   - any other `http(s)://…` → unchanged (external / legacy Base44 CDN URL)
 *   - already a path / empty / non-string → unchanged
 */
export function toStoragePath(value: unknown): unknown {
  if (typeof value !== 'string' || !value) return value;
  const i = value.indexOf(PUBLIC_MARKER);
  if (i !== -1) {
    const rest = value.slice(i + PUBLIC_MARKER.length).split(/[?#]/)[0];
    try {
      return decodeURIComponent(rest);
    } catch {
      return rest;
    }
  }
  return value; // external URL or already a path
}

/** `toStoragePath` over an array, preserving order and length. */
export function toStoragePathList(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((v) => toStoragePath(v));
}

/* -------------------------------------------------------------------------- */
/*  uploads                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Upload a public asset (venue / event / post / avatar image). Lands in the
 * `uploads` bucket under the caller's own uid folder (RLS enforces this).
 * Returns `{ file_url, path }`; `file_url` is a public URL, `path` is the
 * bucket-prefixed value the DB stores.
 */
export async function uploadFile(file: File): Promise<PublicUploadResult> {
  const uid = await sessionUserId();
  const objectPath = `${uid}/${randomId()}.${extensionFor(file)}`;
  const { error } = await getSupabase().storage
    .from(UPLOADS_BUCKET)
    .upload(objectPath, file, { contentType: file.type || undefined, upsert: false });
  if (error) throw new Error(`storage.uploadFile: ${error.message}`);

  const path = `${UPLOADS_BUCKET}/${objectPath}`;
  return { file_url: toPublicUrl(path) as string, path };
}

/**
 * Upload a private document (verification docs). Lands in the PRIVATE
 * `verification` bucket under the caller's own uid folder. Returns
 * `{ file_uri, path }` where `file_uri` is the bucket-relative object path
 * (opaque — access is via a signed URL from `viewVerificationDoc`).
 */
export async function uploadPrivateFile(file: File): Promise<PrivateUploadResult> {
  const uid = await sessionUserId();
  const objectPath = `${uid}/${randomId()}.${extensionFor(file)}`;
  const { error } = await getSupabase().storage
    .from(VERIFICATION_BUCKET)
    .upload(objectPath, file, { contentType: file.type || undefined, upsert: false });
  if (error) throw new Error(`storage.uploadPrivateFile: ${error.message}`);

  return { file_uri: objectPath, path: objectPath };
}

export default { uploadFile, uploadPrivateFile };
