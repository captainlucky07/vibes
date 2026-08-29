/**
 * File uploads. Step 3 wraps Base44 `integrations.Core.UploadFile` /
 * `UploadPrivateFile`. Return shapes are kept as Base44 emits them
 * (`{ file_url }` / `{ file_uri }`) so call sites are unchanged; the normalised
 * `{ url } / { path }` shape arrives with the Supabase Storage cutover.
 * Does NOT migrate any stored objects.
 */
export interface PublicUploadResult {
  file_url: string;
}

export interface PrivateUploadResult {
  file_uri: string;
}
