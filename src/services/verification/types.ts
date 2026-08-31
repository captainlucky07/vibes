/**
 * Verification workflow.
 *
 * Base44 `VerificationDocument` is a flat row with a direct `application_id`.
 * Supabase splits it: `verification_documents` (the file + metadata) hangs off a
 * `verification_requests` row (the review lifecycle), which points at the subject
 * (`subject_type` + `subject_id`) and — for a business — the
 * `business_applications` row that prompted it (migration 0019).
 *
 * The provider (`supabase.ts`) maps a document row + its request embed back to
 * the Base44-facing shape below. `file_uri` is the PRIVATE storage path
 * (`{uid}/{uuid}.{ext}` in the `verification` bucket), never a public URL — real
 * access is a short-lived signed URL from the admin-only `viewVerificationDoc`
 * function. Professional-profile (`verification_status → 'pending'`) self-requests
 * still go through the `artists` service, not this one.
 */
export interface VerificationDocument {
  id: string;
  /** Base44 `owner_id` ⇄ `verification_documents.uploaded_by`. */
  owner_id?: string;
  /** Base44 `applicant_type` ⇄ `verification_requests.subject_type`. */
  applicant_type?: string;
  /** Base44 `application_id` ⇄ `verification_requests.application_id` (business subjects). */
  application_id?: string;
  /** Base44 `document_type` ⇄ `verification_documents.doc_type`. */
  document_type?: string;
  /** Base44 `document_label` ⇄ `verification_documents.doc_label`. */
  document_label?: string;
  /** Base44 `file_uri` ⇄ `verification_documents.storage_path` (private path, not a URL). */
  file_uri?: string;
  file_name?: string;
  /** `uploaded` | `reviewed` | `rejected`. */
  status?: string;
  notes?: string;
  uploaded_at?: string;
  created_date?: string;
  updated_date?: string;
  [k: string]: unknown;
}

export interface ViewDocResult {
  signed_url?: string;
  document?: VerificationDocument;
}

/** `public.doc_status` — a client may only ever create an `'uploaded'` document. */
export const DOC_STATUSES = ['uploaded', 'reviewed', 'rejected'] as const;

/** `public.subject_type`. The live document flow is business-only. */
export const APPLICANT_TYPES = ['business', 'artist', 'promoter', 'staff'] as const;
