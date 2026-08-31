/**
 * Phase 1 Step 14C — VERIFICATION-DOCUMENT reconciliation. READ-ONLY.
 *
 * Compares the Base44 `VerificationDocument` export against live Supabase staging
 * (`verification_documents` + `verification_requests` + `business_applications` +
 * the `verification` Storage bucket). Never writes, never "fixes".
 *
 * `pass = hard === 0`. Skipped / unmappable / unresolved rows are reported but do
 * NOT fail reconciliation; a document that WAS created must match.
 *
 * A failed download is NEVER a reason to delete or null a source — such rows show
 * up here as `missingRows` (info) so the operator can retry.
 *
 * `{ orphans: true }` additionally walks the `verification` bucket and reports
 * objects that no `verification_documents.storage_path` references (info only —
 * cruft to clean up, not an integrity failure).
 */
import { mapVerificationDocumentRow, DOC_COLUMNS, instantEq } from './verification.mjs';
import { sameValue } from './profiles.mjs';
import { listAuthIdIndex } from './supabase-admin.mjs';

const VERIFICATION_BUCKET = 'verification';

async function objectExists(admin, storagePath) {
  if (typeof storagePath !== 'string' || !storagePath.includes('/')) return false;
  const i = storagePath.lastIndexOf('/');
  const folder = storagePath.slice(0, i);
  const name = storagePath.slice(i + 1);
  const { data, error } = await admin.storage.from(VERIFICATION_BUCKET).list(folder, { limit: 100, search: name });
  if (error) return false;
  return Boolean(data && data.some((e) => e.name === name));
}

export async function reconcileVerification(admin, exportList, { orphans = false } = {}) {
  const list = Array.isArray(exportList) ? exportList : [];
  const authIdIndex = await listAuthIdIndex(admin);

  const plans = [];
  const unmappable = [];
  for (const src of list) {
    const m = mapVerificationDocumentRow(src);
    if (m.ok) plans.push(m); else unmappable.push({ legacyId: m.legacyId, reason: m.reason });
  }

  const { count: totalDocs } = await admin
    .from('verification_documents').select('*', { count: 'exact', head: true });

  const missingOwner = [];       // info
  const applicationUnresolved = []; // hard
  const missingRows = [];        // info (may be a failed download — retry)
  const idNotPreserved = [];     // hard
  const wrongSubject = [];       // hard
  const wrongOwnerFolder = [];   // hard
  const danglingObject = [];     // hard
  const fieldMismatches = [];    // hard
  const malformedPath = [];      // hard
  const applicationLinkMismatch = []; // info (historical multi-cycle)
  let matched = 0;

  const openByBusiness = new Map();

  for (const plan of plans) {
    const ownerId = authIdIndex.get(String(plan.ownerLegacyId).toLowerCase()) ?? null;
    if (!ownerId) { missingOwner.push({ legacyId: plan.legacyId, ref: plan.ownerLegacyId }); continue; }

    const { data: app } = await admin
      .from('business_applications').select('id, business_id').eq('id', plan.applicationLegacyId).maybeSingle();
    if (!app) { applicationUnresolved.push({ legacyId: plan.legacyId, applicationLegacyId: plan.applicationLegacyId }); continue; }
    const businessId = app.business_id;

    let row = null;
    if (plan.docId) {
      const { data } = await admin
        .from('verification_documents')
        .select('*, verification_requests!inner(subject_type, subject_id, application_id)')
        .eq('id', plan.docId).maybeSingle();
      row = data;
    } else {
      const { data } = await admin
        .from('verification_documents')
        .select('*, verification_requests!inner(subject_type, subject_id, application_id)')
        .eq('uploaded_by', ownerId).eq('doc_type', plan.doc.doc_type)
        .eq('verification_requests.subject_id', businessId)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      row = data;
    }
    if (!row) { missingRows.push({ legacyId: plan.legacyId, note: 'not in Supabase (never migrated or download failed)' }); continue; }
    matched += 1;

    const req = row.verification_requests ?? {};

    if (plan.keepUuid && String(row.id).toLowerCase() !== plan.docId) {
      idNotPreserved.push({ legacyId: plan.legacyId, supabaseId: row.id });
    }
    if (req.subject_type !== 'business' || String(req.subject_id).toLowerCase() !== String(businessId).toLowerCase()) {
      wrongSubject.push({
        legacyId: plan.legacyId, supabaseId: row.id,
        expected: `business/${businessId}`, actual: `${req.subject_type}/${req.subject_id}`,
      });
    }
    if (req.application_id && String(req.application_id).toLowerCase() !== String(plan.applicationLegacyId).toLowerCase()) {
      applicationLinkMismatch.push({
        legacyId: plan.legacyId, supabaseId: row.id,
        base44: plan.applicationLegacyId, supabase: req.application_id,
        note: 'the business had more than one application; request carries the newest',
      });
    }

    if (String(row.uploaded_by).toLowerCase() !== String(ownerId).toLowerCase()) {
      wrongOwnerFolder.push({ legacyId: plan.legacyId, supabaseId: row.id, field: 'uploaded_by', expected: ownerId, actual: row.uploaded_by });
    }

    const sp = row.storage_path;
    if (typeof sp !== 'string' || /^https?:\/\//i.test(sp) || !/^[0-9a-f-]{16,}\/[^/]+\.[A-Za-z0-9]+$/.test(sp)) {
      malformedPath.push({ legacyId: plan.legacyId, supabaseId: row.id, storagePath: sp });
    } else {
      const folder = sp.slice(0, sp.indexOf('/'));
      if (folder.toLowerCase() !== String(row.uploaded_by).toLowerCase()) {
        wrongOwnerFolder.push({ legacyId: plan.legacyId, supabaseId: row.id, field: 'storage folder', expected: row.uploaded_by, actual: folder });
      }
      if (!(await objectExists(admin, sp))) {
        danglingObject.push({ legacyId: plan.legacyId, supabaseId: row.id, storagePath: sp });
      }
    }

    for (const col of DOC_COLUMNS) {
      if (!sameValue(row[col], plan.doc[col])) {
        fieldMismatches.push({ legacyId: plan.legacyId, supabaseId: row.id, field: col, base44: plan.doc[col], supabase: row[col] });
      }
    }
    if (plan.createdAt && !instantEq(row.created_at, plan.createdAt)) {
      // created_at drift is informational (Step 13 precedent) — not counted hard.
      applicationLinkMismatch.push({ legacyId: plan.legacyId, supabaseId: row.id, field: 'created_at', base44: plan.createdAt, supabase: row.created_at, note: 'timestamp drift (left as-is)' });
    }
  }

  // duplicate open request per business
  const { data: allOpen } = await admin
    .from('verification_requests').select('id, subject_id')
    .eq('subject_type', 'business').not('status', 'in', '(verified,rejected,suspended)');
  for (const r of allOpen ?? []) {
    const arr = openByBusiness.get(r.subject_id) ?? [];
    arr.push(r.id);
    openByBusiness.set(r.subject_id, arr);
  }
  const duplicateOpenRequest = [];
  for (const [businessId, ids] of openByBusiness) {
    if (ids.length > 1) duplicateOpenRequest.push({ businessId, requestIds: ids });
  }

  // orphaned objects: files in the `verification` bucket that no document references (info)
  const orphanObjects = [];
  if (orphans) {
    const referenced = new Set();
    for (let from = 0; ; from += 1000) {
      const { data: rows } = await admin
        .from('verification_documents').select('storage_path').range(from, from + 999);
      for (const r of rows ?? []) if (r.storage_path) referenced.add(String(r.storage_path));
      if (!rows || rows.length < 1000) break;
    }
    // layout: verification/{uid}/{uuid}.{ext} — walk one level of uid folders
    const { data: folders } = await admin.storage.from(VERIFICATION_BUCKET).list('', { limit: 10000 });
    for (const folder of folders ?? []) {
      if (folder.id) continue; // a bare file at the bucket root — impossible under storage_path_is_safe
      const { data: files } = await admin.storage.from(VERIFICATION_BUCKET).list(folder.name, { limit: 10000 });
      for (const f of files ?? []) {
        const full = `${folder.name}/${f.name}`;
        if (!referenced.has(full)) orphanObjects.push(full);
      }
    }
  }

  const hard = applicationUnresolved.length + idNotPreserved.length + wrongSubject.length
    + wrongOwnerFolder.length + danglingObject.length + fieldMismatches.length
    + malformedPath.length + duplicateOpenRequest.length;

  return {
    pass: hard === 0,
    totals: {
      inExport: list.length,
      mappable: plans.length,
      unmappable: unmappable.length,
      matched,
      totalInSupabase: totalDocs ?? 0,
      orphans: orphanObjects.length,
    },
    discrepancies: {
      unmappable, missingOwner, applicationUnresolved, missingRows, idNotPreserved,
      wrongSubject, wrongOwnerFolder, danglingObject, malformedPath, fieldMismatches,
      applicationLinkMismatch, duplicateOpenRequest, orphanObjects,
    },
  };
}
