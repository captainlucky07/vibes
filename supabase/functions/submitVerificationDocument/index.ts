// Phase 1 Step 14C — sanctioned server-side path for a user to attach a private
// verification document to their business application.
//
// Why a function: `verification_documents.request_id` is NOT NULL and a
// `verification_request` must (a) point at the caller's business
// (`subject_id = businesses.id`) and (b) be created with `status = 'pending'`
// while satisfying the one-open-request-per-subject index. The client has only a
// Base44 `application_id`; resolving it to a business, proving ownership,
// get-or-creating the request and validating the uploaded object is a single
// server operation. Mirrors the Base44 `VerificationDocument.create` contract
// closely enough for the provider to consume the result directly.
//
// SECURITY: the uploader is `caller.id` from the verified token — a client
// `owner_id` / `request_id` / `uploaded_by` is never used. `status` may only be
// 'uploaded'. The supplied storage path must sit in the caller's own
// `verification/{uid}/` folder and the object must already exist. The
// service-role key never leaves this process.
//
// Deno runtime.

import { json, preflight } from '../_shared/http.ts';
import { envReady, resolveCaller, serviceClient } from '../_shared/auth.ts';

const VERIFICATION_BUCKET = 'verification';
const DOC_SELECT = '*, verification_requests!inner(subject_type, subject_id, application_id)';
const OPEN_REQUEST_EXCLUDE = '(verified,rejected,suspended)'; // verification_requests_open_uniq predicate
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
function instant(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Byte-for-byte the intent of `public.storage_path_is_safe`. */
function pathIsSafe(name: string): boolean {
  return typeof name === 'string'
    && name.length >= 3 && name.length <= 512
    && !/(^|\/)\.\.(\/|$)/.test(name)
    && name[0] !== '/'
    && !name.includes('\\')
    && /^[A-Za-z0-9._/-]+$/.test(name);
}

type Row = Record<string, unknown>;

/** A `verification_documents` row (+ request embed) → the Base44-facing shape. */
function shape(row: Row): Row {
  const req = (row.verification_requests as Row | null) ?? {};
  return {
    id: String(row.id ?? ''),
    owner_id: row.uploaded_by ?? undefined,
    applicant_type: req.subject_type ?? undefined,
    application_id: req.application_id ?? undefined,
    document_type: row.doc_type ?? undefined,
    document_label: row.doc_label ?? undefined,
    file_uri: row.storage_path ?? undefined,
    file_name: row.file_name ?? undefined,
    status: row.status ?? undefined,
    notes: row.notes ?? undefined,
    uploaded_at: row.uploaded_at ?? undefined,
    created_date: row.created_at ?? undefined,
    updated_date: row.updated_at ?? undefined,
  };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!envReady()) return json({ error: 'Server misconfigured' }, 500);

  try {
    // ---- 1. authenticate (verified token only) --------------------------
    const caller = await resolveCaller(req);
    if (!caller) return json({ error: 'Unauthorized' }, 401);

    // ---- 2. parse + validate the body -------------------------------
    const body = await req.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid payload' }, 400);
    }
    const b = body as Row;

    const applicantType = str(b.applicant_type);
    if (applicantType !== 'business') {
      return json({ error: 'Unsupported applicant_type — only "business" documents go through this function' }, 400);
    }

    const applicationId = str(b.application_id);
    if (!applicationId || !UUID_RE.test(applicationId)) {
      return json({ error: 'application_id (a uuid) is required' }, 400);
    }

    const fileUri = str(b.file_uri);
    if (!fileUri) return json({ error: 'file_uri is required' }, 400);
    if (!pathIsSafe(fileUri)) return json({ error: 'Invalid storage path' }, 400);
    const segs = fileUri.split('/');
    if (segs.length < 2 || segs[0] !== caller.id) {
      return json({ error: 'Storage path is not in your verification folder' }, 403);
    }
    const folder = segs.slice(0, -1).join('/');
    const filename = segs[segs.length - 1];

    const docType = str(b.document_type);
    if (!docType) return json({ error: 'document_type is required' }, 400);
    const docLabel = str(b.document_label);
    const fileName = str(b.file_name);

    if (b.status != null && b.status !== 'uploaded') {
      return json({ error: 'A new verification document must have status "uploaded"' }, 400);
    }

    const admin = serviceClient();

    // ---- 3. the uploaded object must already exist ------------------
    const { data: listed, error: lErr } = await admin.storage
      .from(VERIFICATION_BUCKET)
      .list(folder, { limit: 100, search: filename });
    if (lErr) {
      console.error('submitVerificationDocument: storage list failed', lErr.message);
      return json({ error: 'Could not verify the upload' }, 500);
    }
    if (!listed || !listed.some((e) => e.name === filename)) {
      return json({ error: 'Storage object not found — upload the file first' }, 404);
    }

    // ---- 4. resolve the application → its business -----------------
    const { data: app, error: aErr } = await admin
      .from('business_applications')
      .select('id, business_id')
      .eq('id', applicationId)
      .maybeSingle();
    if (aErr) {
      console.error('submitVerificationDocument: application lookup failed', aErr.message);
      return json({ error: 'Could not load the application' }, 500);
    }
    if (!app) return json({ error: 'Application not found' }, 404);
    const businessId = app.business_id as string;

    // ---- 5. the caller must be a member of that business ----------
    const { data: member, error: mErr } = await admin
      .from('business_members')
      .select('user_id')
      .eq('business_id', businessId)
      .eq('user_id', caller.id)
      .maybeSingle();
    if (mErr) {
      console.error('submitVerificationDocument: membership lookup failed', mErr.message);
      return json({ error: 'Could not load the application' }, 500);
    }
    if (!member) return json({ error: 'You are not a member of this business' }, 403);

    // ---- 6. get-or-create the pending request for the business ---
    let request: Row | null = null;
    let requestCreated = false;

    const { data: open, error: oErr } = await admin
      .from('verification_requests')
      .select('id, application_id')
      .eq('subject_type', 'business')
      .eq('subject_id', businessId)
      .not('status', 'in', OPEN_REQUEST_EXCLUDE)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (oErr) {
      console.error('submitVerificationDocument: request lookup failed', oErr.message);
      return json({ error: 'Could not start the review' }, 500);
    }

    if (open) {
      request = open;
      if (open.application_id !== applicationId) {
        await admin.from('verification_requests')
          .update({ application_id: applicationId }).eq('id', open.id);
      }
    } else {
      const ins = await admin
        .from('verification_requests')
        .insert({ subject_type: 'business', subject_id: businessId, status: 'pending', application_id: applicationId })
        .select('id, application_id')
        .single();
      if (ins.error) {
        // race — another request appeared; reuse it
        const { data: raced } = await admin
          .from('verification_requests')
          .select('id, application_id')
          .eq('subject_type', 'business')
          .eq('subject_id', businessId)
          .not('status', 'in', OPEN_REQUEST_EXCLUDE)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (!raced) {
          console.error('submitVerificationDocument: request insert failed', ins.error.message);
          return json({ error: 'Could not start the review' }, 500);
        }
        request = raced;
      } else {
        request = ins.data;
        requestCreated = true;
      }
    }

    // ---- 7. insert the document ----------------------------------
    const row: Row = {
      request_id: (request as Row).id,
      uploaded_by: caller.id,
      storage_path: fileUri,
      doc_type: docType,
      doc_label: docLabel,
      file_name: fileName,
      status: 'uploaded',
      notes: str(b.notes),
    };
    const uploadedAt = instant(b.uploaded_at);
    if (uploadedAt) row.uploaded_at = uploadedAt;

    const { data: doc, error: dErr } = await admin
      .from('verification_documents')
      .insert(row)
      .select(DOC_SELECT)
      .single();

    if (dErr || !doc) {
      console.error('submitVerificationDocument: document insert failed', dErr?.message);
      // only clean up if nothing else already references this object
      const { data: already } = await admin
        .from('verification_documents').select('id').eq('storage_path', fileUri).maybeSingle();
      if (!already) {
        if (requestCreated) await admin.from('verification_requests').delete().eq('id', (request as Row).id);
        try { await admin.storage.from(VERIFICATION_BUCKET).remove([fileUri]); } catch { /* best effort */ }
      }
      return json({ error: 'Could not save the document' }, 500);
    }

    return json({ document: shape(doc as Row) });
  } catch (e) {
    console.error('submitVerificationDocument: unhandled', e instanceof Error ? e.message : e);
    return json({ error: 'Internal error' }, 500);
  }
});
