/**
 * Supabase provider for the Verification domain (Phase 1 Step 14C). Selected only
 * when `VITE_BACKEND_verification=supabase` (staging). Production keeps the flag
 * unset and stays on Base44; `verification/base44.ts` is unchanged.
 *
 * DATA MODEL
 *   verification_documents  — the file + metadata (uploaded_by, storage_path, doc_type…)
 *        ↓ request_id
 *   verification_requests   — the review lifecycle (subject_type, subject_id, status)
 *        ↓ application_id (migration 0019, business subjects only)
 *   business_applications   — preserves the Base44 BusinessApplication.id (Step 14B)
 *
 * SECURITY MODEL — relied on, never weakened:
 *   - `verification_documents_select` (0017): `uploaded_by = auth.uid() OR is_admin()`
 *     — a normal caller only ever sees documents they uploaded; an admin sees all.
 *   - `verification_documents` has NO client-safe INSERT that can resolve the
 *     subject / create the request atomically → `createVerificationDocument` goes
 *     through the `submitVerificationDocument` Edge Function (verified caller,
 *     service role). It never trusts a client `owner_id` / `request_id`.
 *   - the `verification` bucket is PRIVATE; `file_uri` stays a bucket path, never a
 *     public URL. Real access is `viewVerificationDoc` (admin-only signed URL).
 * The browser only ever holds the anon key + the user's session.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import type { VerificationDocument, ViewDocResult } from './types';

/** Every document has a request (NOT NULL FK) → an inner embed is always safe. */
const DOC_SELECT =
  '*, verification_requests!inner(subject_type, subject_id, application_id)';

type Row = Record<string, unknown>;

/**
 * A `verification_documents` row (+ request embed) → the Base44-facing shape.
 * Named export for unit tests; `index.ts` consumes only the default export.
 */
export function toDoc(row: Row | null): VerificationDocument {
  const r = row ?? {};
  const req = (r.verification_requests as Row | null) ?? {};
  return {
    id: String(r.id ?? ''),
    owner_id: (r.uploaded_by as string | undefined) ?? undefined,
    applicant_type: (req.subject_type as string | undefined) ?? undefined,
    application_id: (req.application_id as string | undefined) ?? undefined,
    document_type: (r.doc_type as string | undefined) ?? undefined,
    document_label: (r.doc_label as string | undefined) ?? undefined,
    file_uri: (r.storage_path as string | undefined) ?? undefined,
    file_name: (r.file_name as string | undefined) ?? undefined,
    status: (r.status as string | undefined) ?? undefined,
    notes: (r.notes as string | undefined) ?? undefined,
    uploaded_at: (r.uploaded_at as string | undefined) ?? undefined,
    created_date: (r.created_at as string | undefined) ?? undefined,
    updated_date: (r.updated_at as string | undefined) ?? undefined,
  };
}

/* -------------------------------------------------------------------------- */
/*  list                                                                       */
/* -------------------------------------------------------------------------- */

export async function listVerificationDocuments(
  params: ListParams = {},
): Promise<VerificationDocument[]> {
  const { where = {}, sort, limit } = params;
  const {
    owner_id: ownerId,
    applicant_type: applicantType,
    created_date: _cd,
    ...rest
  } = where as Row;

  let q = getSupabase().from('verification_documents').select(DOC_SELECT);

  if (ownerId != null) q = q.eq('uploaded_by', ownerId as string);
  if (applicantType != null) {
    q = q.eq('verification_requests.subject_type', applicantType as string);
  }
  for (const [k, v] of Object.entries(rest)) q = q.eq(k, v as never);

  if (sort) {
    const desc = sort.startsWith('-');
    const col = (desc ? sort.slice(1) : sort).replace(/^created_date$/, 'created_at');
    q = q.order(col, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toDoc);
}

/* -------------------------------------------------------------------------- */
/*  create — via the Edge Function (subject resolution + request creation)     */
/* -------------------------------------------------------------------------- */

export async function createVerificationDocument(
  data: Partial<VerificationDocument>,
): Promise<VerificationDocument> {
  // The Edge Function identifies the uploader from the verified token — the
  // client-supplied owner_id / any request id is never trusted. `status` may
  // only ever be 'uploaded'.
  if (data.status != null && data.status !== 'uploaded') {
    throw new Error(`createVerificationDocument: a new document must be 'uploaded' (got ${JSON.stringify(data.status)})`);
  }

  const { data: res, error } = await getSupabase()
    .functions.invoke<{ document?: VerificationDocument; error?: string }>(
      'submitVerificationDocument',
      { body: data },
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
  if (res && typeof res.error === 'string') throw new Error(res.error);
  if (!res || !res.document) throw new Error('createVerificationDocument: unexpected response');
  return res.document;
}

/* -------------------------------------------------------------------------- */
/*  viewVerificationDoc — admin-only signed URL (Step 13, unchanged)           */
/* -------------------------------------------------------------------------- */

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

// `verification/index.ts` consumes a default export (unchanged since Step 3).
export default { listVerificationDocuments, createVerificationDocument, viewVerificationDoc };
