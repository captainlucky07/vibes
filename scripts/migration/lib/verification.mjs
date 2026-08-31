/**
 * Phase 1 Step 14C — VERIFICATION-DOCUMENT migration.
 *
 * Prereqs: Step 5 (users), Step 14B (business applications — the `application_id`
 * bridge and the owner's `businesses` + `business_owner` membership).
 *
 * Base44 `VerificationDocument` is a flat row with a direct `application_id`.
 * Supabase splits it:
 *   - `verification_documents` — the file + metadata (uploaded_by, storage_path…)
 *   - `verification_requests`  — the review lifecycle (subject_type, subject_id,
 *                                status, application_id [migration 0019])
 *
 * Per document:
 *   - resolve `owner_id` → the Step-5 auth id. Unresolved → skipped, reported.
 *   - resolve `application_id` → `business_applications.id` (Step 14B preserved
 *     the Base44 UUID) → `business_id`. Unresolved → skipped, reported.
 *   - the owner must be a member of that business (RLS `owns_verification_subject`);
 *     if not → skipped, reported (never fabricate a membership).
 *   - get-or-create ONE open `verification_request` per business (the
 *     `verification_requests_open_uniq` index allows only one), stamping
 *     `application_id` from the newest document processed.
 *   - PRESERVE the Base44 `VerificationDocument.id` (a v4 UUID) as
 *     `verification_documents.id`.
 *   - fetch the PRIVATE Base44 file (a signed URL via the Base44 admin SDK),
 *     upload the bytes to `verification/{uploaded_by}/{uuid}.{ext}`, store that
 *     path. A failed download leaves the source untouched and creates NO row.
 *
 * PURE mapping below; the engine takes an admin (service-role) client and an
 * injected `signAndDownload`. Node CLI only — never bundled.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const VERIF_MIGRATION_VERSION = 'phase1-step14c-verification-v1';

export const VERIFICATION_BUCKET = 'verification';

const DOC_STATUS = new Set(['uploaded', 'reviewed', 'rejected']);
/** `verification_documents` columns this migration compares/owns on re-run. */
export const DOC_COLUMNS = ['doc_type', 'doc_label', 'file_name', 'status', 'notes'];

const EXT_FROM_MIME = {
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'application/pdf': 'pdf',
};
const ALLOWED_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'pdf']);

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function instant(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
export function instantEq(a, b) {
  const x = a == null || a === '' ? null : Date.parse(a);
  const y = b == null || b === '' ? null : Date.parse(b);
  return x === y;
}
function randomId() {
  return (globalThis.crypto?.randomUUID?.())
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
/** ext from a Base44 file_uri (…/name.ext or ?...name.ext), else null. */
export function extFromUri(uri) {
  if (typeof uri !== 'string') return null;
  const m = /\.([A-Za-z0-9]{1,8})(?:$|\?|#|&)/.exec(uri);
  if (!m) return null;
  const e = m[1].toLowerCase();
  if (!ALLOWED_EXT.has(e)) return null;
  return e === 'jpeg' ? 'jpg' : e;
}
export function extFor(contentType, uri) {
  const ct = (contentType ?? '').split(';')[0].trim().toLowerCase();
  return EXT_FROM_MIME[ct] ?? extFromUri(uri) ?? 'bin';
}

/** The bucket-relative destination path for a migrated object. */
export function destinationPath(uploadedBy, ext) {
  const safe = ALLOWED_EXT.has(ext) ? (ext === 'jpeg' ? 'jpg' : ext) : 'bin';
  return `${uploadedBy}/${randomId()}.${safe}`;
}

/** Map one Base44 `VerificationDocument` record → the Supabase column values. Pure. */
export function mapVerificationDocumentRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const ownerLegacyId = src?.owner_id != null ? String(src.owner_id) : null;
  if (!ownerLegacyId) return { ok: false, reason: 'missing-owner', legacyId };

  const applicantType = str(src?.applicant_type) ?? 'business';
  if (applicantType !== 'business') {
    // The live document flow is business-only; professional-profile verification
    // is `verification_status` on the artists service, not a document.
    return { ok: false, reason: 'unsupported-applicant-type', legacyId, applicantType };
  }

  const applicationLegacyId = src?.application_id != null ? String(src.application_id) : null;
  if (!applicationLegacyId) return { ok: false, reason: 'missing-application', legacyId };

  const fileUri = str(src?.file_uri);
  if (!fileUri) return { ok: false, reason: 'missing-file-uri', legacyId };

  const docType = str(src?.document_type);
  if (!docType) return { ok: false, reason: 'missing-doc-type', legacyId };

  const keepUuid = isUuid(legacyId);
  const status = DOC_STATUS.has(src?.status) ? src.status : 'uploaded';
  const createdAt = instant(src?.created_date ?? src?.created_at);

  return {
    ok: true,
    legacyId,
    keepUuid,
    docId: keepUuid ? legacyId.toLowerCase() : null,
    ownerLegacyId,
    applicationLegacyId,
    applicantType: 'business',
    fileUri,
    uploadedAt: instant(src?.uploaded_at),
    createdAt,
    createdMs: createdAt ? Date.parse(createdAt) : 0,
    doc: {
      doc_type: docType,
      doc_label: str(src?.document_label),
      file_name: str(src?.file_name),
      status,
      notes: str(src?.notes),
    },
  };
}

/** get-or-create the single open verification request for a business. */
async function openRequestId(admin, businessId, applicationId, { apply, seenRequests, notes }) {
  if (seenRequests.has(businessId)) return seenRequests.get(businessId);

  const { data: open, error } = await admin
    .from('verification_requests')
    .select('id, application_id')
    .eq('subject_type', 'business')
    .eq('subject_id', businessId)
    .not('status', 'in', '(verified,rejected,suspended)')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`verification_requests.select(${businessId}): ${error.message}`);

  if (open) {
    if (apply && applicationId && open.application_id !== applicationId) {
      await admin.from('verification_requests').update({ application_id: applicationId }).eq('id', open.id);
      notes.push(`request ${open.id}: application_id → ${applicationId}`);
    }
    seenRequests.set(businessId, open.id);
    return open.id;
  }

  if (!apply) {
    seenRequests.set(businessId, null); // dry-run marker
    return null;
  }

  const ins = await admin
    .from('verification_requests')
    .insert({ subject_type: 'business', subject_id: businessId, status: 'pending', application_id: applicationId })
    .select('id')
    .single();
  if (ins.error) {
    const { data: raced } = await admin
      .from('verification_requests')
      .select('id')
      .eq('subject_type', 'business')
      .eq('subject_id', businessId)
      .not('status', 'in', '(verified,rejected,suspended)')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!raced) throw new Error(`verification_requests.insert(${businessId}): ${ins.error.message}`);
    seenRequests.set(businessId, raced.id);
    return raced.id;
  }
  notes.push(`created verification_request ${ins.data.id} for business ${businessId}`);
  seenRequests.set(businessId, ins.data.id);
  return ins.data.id;
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapVerificationDocumentRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map,
 *           signAndDownload:(uri:string)=>Promise<{bytes:Uint8Array,contentType?:string,ext?:string}|null>,
 *           seenRequests:Map }} opts
 */
export async function migrateVerificationDocumentOne(admin, plan, opts) {
  const { apply, authIdIndex, signAndDownload, seenRequests } = opts;
  const notes = [];

  const ownerId = authIdIndex.get(String(plan.ownerLegacyId).toLowerCase()) ?? null;
  if (!ownerId) {
    return {
      kind: 'verification_document', legacyId: plan.legacyId, rowId: null,
      action: 'skipped(owner-unresolved)', changed: [],
      notes: [`owner ${plan.ownerLegacyId} not migrated (run Step 5) — document NOT created`],
    };
  }

  const { data: app, error: aErr } = await admin
    .from('business_applications').select('id, business_id').eq('id', plan.applicationLegacyId).maybeSingle();
  if (aErr) throw new Error(`business_applications.select(${plan.applicationLegacyId}): ${aErr.message}`);
  if (!app) {
    return {
      kind: 'verification_document', legacyId: plan.legacyId, rowId: null,
      action: 'skipped(application-unresolved)', changed: [],
      notes: [`application ${plan.applicationLegacyId} not migrated (run Step 14B) — document NOT created`],
    };
  }
  const businessId = app.business_id;

  const { data: member, error: mErr } = await admin
    .from('business_members').select('user_id')
    .eq('business_id', businessId).eq('user_id', ownerId).maybeSingle();
  if (mErr) throw new Error(`business_members.select(${businessId}): ${mErr.message}`);
  if (!member) {
    return {
      kind: 'verification_document', legacyId: plan.legacyId, rowId: null,
      action: 'skipped(owner-not-member)', changed: [], ownerId, businessId,
      notes: [`uploader ${ownerId} is not a member of business ${businessId} — document NOT created`],
    };
  }

  const requestId = await openRequestId(admin, businessId, plan.applicationLegacyId, { apply, seenRequests, notes });

  // locate an existing document
  let existing = null;
  if (plan.docId) {
    const { data, error } = await admin
      .from('verification_documents').select('*').eq('id', plan.docId).maybeSingle();
    if (error) throw new Error(`verification_documents.select(${plan.docId}): ${error.message}`);
    existing = data;
  } else if (requestId) {
    const { data, error } = await admin
      .from('verification_documents').select('*')
      .eq('request_id', requestId).eq('uploaded_by', ownerId).eq('doc_type', plan.doc.doc_type)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error(`verification_documents.select(match): ${error.message}`);
    existing = data;
    if (existing) notes.push(`legacy id ${plan.legacyId} not a UUID — matched on (request, uploader, doc_type)`);
  }

  const target = {
    doc_type: plan.doc.doc_type,
    doc_label: plan.doc.doc_label,
    file_name: plan.doc.file_name,
    status: plan.doc.status,
    notes: plan.doc.notes,
  };

  if (existing) {
    const changed = DOC_COLUMNS.filter((k) => !sameValue(existing[k], target[k]));
    if (plan.createdAt && !instantEq(existing.created_at, plan.createdAt)) {
      notes.push(`created_at drift: db ${existing.created_at} vs export ${plan.createdAt} (left as-is)`);
    }
    let action = 'unchanged';
    if (changed.length) {
      action = apply ? 'updated' : 'would-update';
      if (apply) {
        const patch = {};
        for (const k of changed) patch[k] = target[k];
        const { error } = await admin.from('verification_documents').update(patch).eq('id', existing.id);
        if (error) throw new Error(`verification_documents.update(${existing.id}): ${error.message}`);
      }
    }
    return {
      kind: 'verification_document', legacyId: plan.legacyId, rowId: existing.id, action, changed,
      ownerId, businessId, requestId, storagePath: existing.storage_path, notes,
    };
  }

  // new document
  if (!apply) {
    return {
      kind: 'verification_document', legacyId: plan.legacyId, rowId: plan.docId, action: 'would-create',
      changed: DOC_COLUMNS.slice(), ownerId, businessId, requestId: requestId ?? null,
      notes: [...notes, `would fetch ${plan.fileUri} → ${VERIFICATION_BUCKET}/${ownerId}/…`],
    };
  }

  // fetch the private Base44 file
  let file;
  try {
    file = await signAndDownload(plan.fileUri);
  } catch (e) {
    return {
      kind: 'verification_document', legacyId: plan.legacyId, rowId: null, action: 'skipped(download-failed)',
      changed: [], ownerId, businessId, requestId,
      notes: [`could not fetch ${plan.fileUri}: ${e.message} — source untouched, no row created`],
    };
  }
  if (!file || !file.bytes) {
    return {
      kind: 'verification_document', legacyId: plan.legacyId, rowId: null, action: 'skipped(download-failed)',
      changed: [], ownerId, businessId, requestId,
      notes: [`no bytes for ${plan.fileUri} — source untouched, no row created`],
    };
  }

  const ext = file.ext ?? extFor(file.contentType, plan.fileUri);
  const dest = destinationPath(ownerId, ext);
  const up = await admin.storage.from(VERIFICATION_BUCKET).upload(dest, file.bytes, {
    contentType: file.contentType || undefined,
    upsert: true,
  });
  if (up.error) {
    return {
      kind: 'verification_document', legacyId: plan.legacyId, rowId: null, action: 'error',
      changed: [], ownerId, businessId, requestId,
      notes: [`upload failed for ${dest}: ${up.error.message}`],
    };
  }

  const insert = {
    request_id: requestId,
    uploaded_by: ownerId,
    storage_path: dest,
    doc_type: target.doc_type,
    doc_label: target.doc_label,
    file_name: target.file_name,
    status: target.status,
    notes: target.notes,
  };
  if (plan.docId) insert.id = plan.docId;
  if (plan.uploadedAt) insert.uploaded_at = plan.uploadedAt;
  if (plan.createdAt) insert.created_at = plan.createdAt;

  let res = await admin.from('verification_documents').insert(insert).select('id').single();
  if (res.error && (res.error.code === '23505' || /duplicate key/i.test(res.error.message ?? ''))) {
    const { data } = await admin.from('verification_documents').select('id, storage_path').eq('id', plan.docId).maybeSingle();
    if (data) {
      // the row already exists — drop the object we just uploaded, keep the row's
      try { await admin.storage.from(VERIFICATION_BUCKET).remove([dest]); } catch { /* best effort */ }
      return {
        kind: 'verification_document', legacyId: plan.legacyId, rowId: data.id, action: 'unchanged', changed: [],
        ownerId, businessId, requestId, storagePath: data.storage_path, notes,
      };
    }
  }
  if (res.error) {
    try { await admin.storage.from(VERIFICATION_BUCKET).remove([dest]); } catch { /* best effort */ }
    throw new Error(`verification_documents.insert(${plan.legacyId}): ${res.error.message}`);
  }

  return {
    kind: 'verification_document', legacyId: plan.legacyId, rowId: res.data.id, action: 'created',
    changed: DOC_COLUMNS.slice(), ownerId, businessId, requestId, storagePath: dest, notes,
  };
}

/** Pre-flight. No side effects. */
export function analyzeVerificationDocuments(list, ctx = {}) {
  const rows = Array.isArray(list) ? list : [];
  const unmappable = [];
  const remapped = [];
  const missingOwner = [];
  const missingApplication = [];
  const byId = new Map();
  const byBusiness = new Map();
  let mappable = 0;

  for (const src of rows) {
    const m = mapVerificationDocumentRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
    if (ctx.authIdIndex && !ctx.authIdIndex.get(String(m.ownerLegacyId).toLowerCase())) {
      missingOwner.push({ legacyId: m.legacyId, ownerLegacyId: m.ownerLegacyId });
    }
    if (ctx.applicationIds && !ctx.applicationIds.has(String(m.applicationLegacyId).toLowerCase())) {
      missingApplication.push({ legacyId: m.legacyId, applicationLegacyId: m.applicationLegacyId });
    }
    byBusiness.set(m.applicationLegacyId, (byBusiness.get(m.applicationLegacyId) ?? 0) + 1);
  }

  return {
    version: VERIF_MIGRATION_VERSION,
    count: rows.length,
    mappable,
    unmappable,
    remapped,
    missingOwner,
    missingApplication,
    duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
    documentsPerApplication: [...byBusiness.entries()].map(([application, count]) => ({ application, count })),
  };
}
