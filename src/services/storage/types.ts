/**
 * File uploads + the URL ⇄ Storage-path translation boundary (Phase 1 Step 13).
 *
 * Base44 (`storage/base44.ts`, unchanged) wraps `integrations.Core.UploadFile` /
 * `UploadPrivateFile` and returns the raw Base44 shapes (`{ file_url }` /
 * `{ file_uri }`). The Supabase provider (`storage/supabase.ts`) uploads to a
 * Supabase Storage bucket and returns the SAME field names plus a `path`:
 *   - `file_url`  — a directly-usable public URL (so existing call sites that
 *                   read `file_url` are unchanged)
 *   - `path`      — the bucket-prefixed object path actually stored in the DB
 *
 * The DB stores the PATH, never a URL. The domain providers translate:
 *   - read : path → public URL   (`toPublicUrl`)
 *   - write: Supabase public URL → path, everything else unchanged
 *            (`toStoragePath`)
 * A legacy `http(s)://` value (a Base44 CDN URL, or an external URL) always
 * passes through untouched, so migration is incremental and the app keeps
 * rendering existing media.
 */
export interface PublicUploadResult {
  /** A directly-usable URL for the uploaded file. */
  file_url: string;
  /** Supabase only: the bucket-prefixed object path stored in the DB. */
  path?: string;
}

export interface PrivateUploadResult {
  /** Opaque reference to the uploaded private file. */
  file_uri: string;
  /** Supabase only: the bucket-relative object path stored in the DB. */
  path?: string;
}
