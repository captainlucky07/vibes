/**
 * Verification workflow. Step 3: Base44 `VerificationDocument` pass-through +
 * the admin-only `viewVerificationDoc` function (returns a short-lived signed
 * URL — documents are never public). The professional-profile
 * `verification_status → 'pending'` self-requests go through the `artists`
 * service.
 */
export interface VerificationDocument {
  id: string;
  owner_id?: string;
  applicant_type?: string;
  application_id?: string;
  document_type?: string;
  document_label?: string;
  file_uri?: string;
  file_name?: string;
  status?: string;
  created_date?: string;
  [k: string]: unknown;
}

export interface ViewDocResult {
  signed_url?: string;
  document?: VerificationDocument;
}
