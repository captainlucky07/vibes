import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapBusinessApplicationRow, migrateBusinessApplicationOne } from '../lib/business-applications.mjs';
import { loadVenueIds } from '../lib/events.mjs';
import {
  mapVerificationDocumentRow, migrateVerificationDocumentOne,
} from '../lib/verification.mjs';
import { reconcileVerification } from '../lib/reconcile-verification.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);

const PNG = Uint8Array.from(atob(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
), (c) => c.charCodeAt(0));

const okDownload = async () => ({ bytes: PNG, contentType: 'image/png', ext: 'png' });
const failDownload = async () => { throw new Error('signed URL 403'); };
const nullDownload = async () => null;

describe.skipIf(!canRun)('Phase 1 Step 14C — verification migration (local stack)', () => {
  let admin;
  beforeAll(async () => { admin = adminClient(URL, SVC); });

  async function seedUser() {
    const src = { id: crypto.randomUUID(), email: `vfm_${rid()}@vibes.test`, display_name: 'V' };
    const { plan } = mapUser(src);
    await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    return plan.authId;
  }
  async function seedApp(ownerId, extra = {}) {
    const appId = crypto.randomUUID();
    const r = await migrateBusinessApplicationOne(admin, mapBusinessApplicationRow({
      id: appId, owner_id: ownerId, business_name: `Biz ${rid()}`, business_type: 'club', status: 'draft', ...extra,
    }), {
      apply: true, authIdIndex: await listAuthIdIndex(admin), venueIds: await loadVenueIds(admin),
      adminUserId: null, seenOpenBusinesses: new Set(),
    });
    return { appId, businessId: r.businessId };
  }
  const ctx = async (over = {}) => ({
    apply: true,
    authIdIndex: await listAuthIdIndex(admin),
    signAndDownload: okDownload,
    seenRequests: new Map(),
    ...over,
  });

  it('creates the document (uuid preserved), creates + tags the request, uploads the object; idempotent + drift', async () => {
    const ownerId = await seedUser();
    const { appId, businessId } = await seedApp(ownerId);
    const docId = crypto.randomUUID();
    const src = {
      id: docId, owner_id: ownerId, applicant_type: 'business', application_id: appId,
      document_type: 'business_registration', document_label: 'Company reg', file_uri: 'base44/private/reg.png',
      file_name: 'reg.png', status: 'uploaded', created_date: '2026-06-01T08:00:00.000Z',
    };
    const c = await ctx();
    const r = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow(src), c);
    expect(r.action).toBe('created');
    expect(r.rowId).toBe(docId);

    const { data: doc } = await admin.from('verification_documents').select('*').eq('id', docId).single();
    expect(doc.doc_type).toBe('business_registration');
    expect(doc.uploaded_by).toBe(ownerId);
    expect(doc.storage_path).toMatch(new RegExp(`^${ownerId}/[0-9a-z-]+\\.png$`, 'i'));
    // the object really landed
    const folder = doc.storage_path.slice(0, doc.storage_path.indexOf('/'));
    const name = doc.storage_path.slice(doc.storage_path.indexOf('/') + 1);
    const { data: listed } = await admin.storage.from('verification').list(folder, { search: name });
    expect(listed.some((e) => e.name === name)).toBe(true);

    // request created for the business + tagged with the application
    const { data: req } = await admin.from('verification_requests').select('*').eq('id', doc.request_id).single();
    expect(req).toMatchObject({ subject_type: 'business', subject_id: businessId, status: 'pending', application_id: appId });

    // idempotent (fresh seenRequests → re-resolves the same open request)
    const again = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow(src), await ctx());
    expect(again.action).toBe('unchanged');

    // drift: mutate a field, re-run → updated (read-model, storage untouched)
    await admin.from('verification_documents').update({ doc_label: 'STALE' }).eq('id', docId);
    const drift = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow(src), await ctx());
    expect(drift.action).toBe('updated');
    const { data: fixed } = await admin.from('verification_documents').select('doc_label').eq('id', docId).single();
    expect(fixed.doc_label).toBe('Company reg');
  });

  it('a second document for the same business reuses the one open request', async () => {
    const ownerId = await seedUser();
    const { appId, businessId } = await seedApp(ownerId);
    const c = await ctx(); // shared seenRequests across the two calls
    const a = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow({
      id: crypto.randomUUID(), owner_id: ownerId, application_id: appId, document_type: 'a', file_uri: 'x/a.png',
      created_date: '2026-06-02T00:00:00Z',
    }), c);
    const b = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow({
      id: crypto.randomUUID(), owner_id: ownerId, application_id: appId, document_type: 'b', file_uri: 'x/b.png',
      created_date: '2026-06-01T00:00:00Z',
    }), c);
    expect(a.action).toBe('created');
    expect(b.action).toBe('created');
    expect(a.requestId).toBe(b.requestId);
    const { data: reqs } = await admin.from('verification_requests').select('id')
      .eq('subject_type', 'business').eq('subject_id', businessId);
    expect(reqs).toHaveLength(1);
  });

  it('unresolved owner / application / non-member → skipped, never a dangling row', async () => {
    const skipOwner = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow({
      id: crypto.randomUUID(), owner_id: crypto.randomUUID(), application_id: crypto.randomUUID(),
      document_type: 'id', file_uri: 'x/y.png',
    }), await ctx());
    expect(skipOwner.action).toBe('skipped(owner-unresolved)');

    const ownerId = await seedUser();
    const skipApp = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow({
      id: crypto.randomUUID(), owner_id: ownerId, application_id: crypto.randomUUID(),
      document_type: 'id', file_uri: 'x/y.png',
    }), await ctx());
    expect(skipApp.action).toBe('skipped(application-unresolved)');

    // an application owned by someone else → the doc's owner is not a member
    const otherOwner = await seedUser();
    const { appId } = await seedApp(otherOwner);
    const skipMember = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow({
      id: crypto.randomUUID(), owner_id: ownerId, application_id: appId, document_type: 'id', file_uri: 'x/y.png',
    }), await ctx());
    expect(skipMember.action).toBe('skipped(owner-not-member)');
  });

  it('a failed download leaves the source untouched and creates NO row', async () => {
    const ownerId = await seedUser();
    const { appId } = await seedApp(ownerId);
    const docId = crypto.randomUUID();
    const src = {
      id: docId, owner_id: ownerId, application_id: appId, document_type: 'id', file_uri: 'base44/gone.png',
    };
    const thrown = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow(src), await ctx({ signAndDownload: failDownload }));
    expect(thrown.action).toBe('skipped(download-failed)');
    const nulled = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow(src), await ctx({ signAndDownload: nullDownload }));
    expect(nulled.action).toBe('skipped(download-failed)');
    const { data } = await admin.from('verification_documents').select('id').eq('id', docId).maybeSingle();
    expect(data).toBe(null);
  });

  it('dry-run writes nothing and never fetches', async () => {
    const ownerId = await seedUser();
    const { appId } = await seedApp(ownerId);
    const docId = crypto.randomUUID();
    const r = await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow({
      id: docId, owner_id: ownerId, application_id: appId, document_type: 'id', file_uri: 'x/y.png',
    }), await ctx({
      apply: false,
      signAndDownload: async () => { throw new Error('dry-run must not fetch'); },
    }));
    expect(r.action).toBe('would-create');
    const { data } = await admin.from('verification_documents').select('id').eq('id', docId).maybeSingle();
    expect(data).toBe(null);
  });

  it('reconcileVerification: clean batch passes; injected drift + dangling object are reported, not fixed', async () => {
    const ownerId = await seedUser();
    const { appId } = await seedApp(ownerId);
    const docId = crypto.randomUUID();
    const exportList = [{
      id: docId, owner_id: ownerId, applicant_type: 'business', application_id: appId,
      document_type: 'id_copy', document_label: 'ID', file_uri: 'base44/id.png', file_name: 'id.png', status: 'uploaded',
    }];
    await migrateVerificationDocumentOne(admin, mapVerificationDocumentRow(exportList[0]), await ctx());

    const clean = await reconcileVerification(admin, exportList);
    expect(clean.pass).toBe(true);

    // field drift
    await admin.from('verification_documents').update({ doc_label: 'CHANGED' }).eq('id', docId);
    const drifted = await reconcileVerification(admin, exportList);
    expect(drifted.pass).toBe(false);
    expect(drifted.discrepancies.fieldMismatches.some((m) => m.legacyId === docId && m.field === 'doc_label')).toBe(true);

    // dangling object
    const { data: row } = await admin.from('verification_documents').select('storage_path').eq('id', docId).single();
    await admin.storage.from('verification').remove([row.storage_path]);
    const dangling = await reconcileVerification(admin, [{ ...exportList[0], document_label: 'CHANGED' }]);
    expect(dangling.discrepancies.danglingObject.some((d) => d.legacyId === docId)).toBe(true);

    // read-only — the row is still there
    const { data: still } = await admin.from('verification_documents').select('id').eq('id', docId).single();
    expect(still.id).toBe(docId);
  });

  it('reconcileVerification({orphans:true}) reports an unreferenced bucket object; default run does not scan', async () => {
    const ownerId = await seedUser();
    // an object with no verification_documents row pointing at it
    const orphan = `${ownerId}/${crypto.randomUUID()}.png`;
    await admin.storage.from('verification').upload(orphan, PNG, { contentType: 'image/png', upsert: true });

    const noScan = await reconcileVerification(admin, []);
    expect(noScan.discrepancies.orphanObjects).toEqual([]); // not scanned
    expect(noScan.totals.orphans).toBe(0);

    const scan = await reconcileVerification(admin, [], { orphans: true });
    expect(scan.discrepancies.orphanObjects).toContain(orphan);
    expect(scan.pass).toBe(true); // orphans are info-only, never a hard failure
  });

  it('MIGRATION_TARGET gate: only local | staging', async () => {
    const { loadConfig } = await import('../lib/config.mjs');
    const saved = process.env.MIGRATION_TARGET;
    process.env.MIGRATION_TARGET = 'production';
    expect(() => loadConfig({ apply: true })).toThrow(/MIGRATION_TARGET/);
    process.env.MIGRATION_TARGET = 'local';
    expect(() => loadConfig({ apply: true })).not.toThrow();
    if (saved === undefined) delete process.env.MIGRATION_TARGET; else process.env.MIGRATION_TARGET = saved;
  });
});
