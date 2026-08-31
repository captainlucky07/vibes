/**
 * Supabase provider for the Verification domain (Phase 1 Step 13, partial).
 * Selected only when `VITE_BACKEND_verification=supabase` (staging).
 *
 * Step 13 wires ONLY `viewVerificationDoc` — the admin-only signed-URL broker
 * for a private document — because the `verification` Storage bucket and the
 * `viewVerificationDoc` Edge Function land in this step. `listVerificationDocuments`
 * and `createVerificationDocument` need the `verification_requests` /
 * `verification_documents` data model wired and are deferred to the
 * verification-domain migration step; they stay `NotImplementedError` here (the
 * domain flag is unset, so this module is never reached in staging or production).
 *
 * The browser only ever holds the anon key + the user's session.
 */
import { getSupabase } from '../_supabase';
import { notImplemented } from '../_shared';
import type { ListParams } from '../_shared';
import type { VerificationDocument, ViewDocResult } from './types';

/** DEFERRED to the verification-domain step (needs the verification_requests model). */
export function listVerificationDocuments(_params: ListParams = {}): Promise<VerificationDocument[]> {
  return notImplemented('verification', 'listVerificationDocuments');
}

/** DEFERRED to the verification-domain step (needs the verification_requests model). */
export function createVerificationDocument(
  _data: Partial<VerificationDocument>,
): Promise<VerificationDocument> {
  return notImplemented('verification', 'createVerificationDocument');
}

/**
 * Admin-only: exchange a document id for a short-lived signed URL via the
 * `viewVerificationDoc` Edge Function (the `verification` bucket is private and
 * `verification_documents` is never public). Mirrors `functions/viewVerificationDoc.js`.
 * Throws with the function's own error message on failure.
 */
export async function viewVerificationDoc(documentId: string): Promise<ViewDocResult> {
  const { data, error } = await getSupabase()
    .functions.invoke<{ signed_url?: string; document?: unknown; error?: string }>(
      'viewVerificationDoc',
      { body: { document_id: documentId } },
    );

  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.json();
        if (parsed && typeof parsed.error === 'string') message = parsed.error;
      } catch { /* keep the transport message */ }
    }
    throw new Error(message);
  }
  if (data && typeof data.error === 'string') throw new Error(data.error);
  if (!data || !data.signed_url) throw new Error('viewVerificationDoc: unexpected response');

  return { signed_url: data.signed_url, document: data.document as VerificationDocument | undefined };
}

export default { listVerificationDocuments, createVerificationDocument, viewVerificationDoc };
