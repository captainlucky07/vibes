import { describe, it, expect } from 'vitest';
import {
  mapVerificationDocumentRow, analyzeVerificationDocuments,
  extFromUri, extFor, destinationPath, VERIF_MIGRATION_VERSION,
} from '../lib/verification.mjs';

const UUID_A = '11111111-2222-4333-8444-555555555555';

describe('Phase 1 Step 14C — verification mapping (pure)', () => {
  it('maps a full Base44 VerificationDocument → Supabase column values', () => {
    const m = mapVerificationDocumentRow({
      id: UUID_A,
      owner_id: 'base44-user-1',
      applicant_type: 'business',
      application_id: 'app-uuid-1',
      document_type: 'business_registration',
      document_label: 'Company registration',
      file_uri: 's3://base44/private/reg.pdf',
      file_name: 'reg.pdf',
      status: 'uploaded',
      notes: 'front + back',
      uploaded_at: '2026-05-01T10:00:00.000Z',
      created_date: '2026-05-01T09:00:00.000Z',
    });
    expect(m.ok).toBe(true);
    expect(m).toMatchObject({
      legacyId: UUID_A, keepUuid: true, docId: UUID_A.toLowerCase(),
      ownerLegacyId: 'base44-user-1', applicationLegacyId: 'app-uuid-1', applicantType: 'business',
      fileUri: 's3://base44/private/reg.pdf',
      uploadedAt: '2026-05-01T10:00:00.000Z',
    });
    expect(m.doc).toEqual({
      doc_type: 'business_registration', doc_label: 'Company registration',
      file_name: 'reg.pdf', status: 'uploaded', notes: 'front + back',
    });
    expect(m.createdMs).toBe(Date.parse('2026-05-01T09:00:00.000Z'));
  });

  it('rejects rows missing a required field', () => {
    expect(mapVerificationDocumentRow({ id: UUID_A }).reason).toBe('missing-owner');
    expect(mapVerificationDocumentRow({ id: UUID_A, owner_id: 'u' }).reason).toBe('missing-application');
    expect(mapVerificationDocumentRow({ id: UUID_A, owner_id: 'u', application_id: 'a' }).reason).toBe('missing-file-uri');
    expect(mapVerificationDocumentRow({ id: UUID_A, owner_id: 'u', application_id: 'a', file_uri: 'x.pdf' }).reason).toBe('missing-doc-type');
  });

  it('only migrates business documents (professional verification is verification_status, not a doc)', () => {
    const m = mapVerificationDocumentRow({
      id: UUID_A, owner_id: 'u', applicant_type: 'artist', application_id: 'a', file_uri: 'x.pdf', document_type: 'id',
    });
    expect(m.ok).toBe(false);
    expect(m.reason).toBe('unsupported-applicant-type');
  });

  it('defaults applicant_type to business and status to uploaded; preserves valid statuses', () => {
    const base = { id: UUID_A, owner_id: 'u', application_id: 'a', file_uri: 'x.pdf', document_type: 'id' };
    expect(mapVerificationDocumentRow(base).applicantType).toBe('business');
    expect(mapVerificationDocumentRow(base).doc.status).toBe('uploaded');
    expect(mapVerificationDocumentRow({ ...base, status: 'nonsense' }).doc.status).toBe('uploaded');
    expect(mapVerificationDocumentRow({ ...base, status: 'reviewed' }).doc.status).toBe('reviewed');
    expect(mapVerificationDocumentRow({ ...base, status: 'rejected' }).doc.status).toBe('rejected');
  });

  it('a non-UUID legacy id cannot be preserved', () => {
    const m = mapVerificationDocumentRow({
      id: 'vd_abc123', owner_id: 'u', application_id: 'a', file_uri: 'x.pdf', document_type: 'id',
    });
    expect(m.ok).toBe(true);
    expect(m.keepUuid).toBe(false);
    expect(m.docId).toBe(null);
  });

  it('extension helpers', () => {
    expect(extFromUri('https://x/y/reg.PDF?token=1')).toBe('pdf');
    expect(extFromUri('foo/bar.jpeg')).toBe('jpg');
    expect(extFromUri('opaque-base44-id')).toBe(null);
    expect(extFor('image/png', 'x')).toBe('png');
    expect(extFor('application/octet-stream', 'a/b.webp')).toBe('webp');
    expect(extFor('', 'nope')).toBe('bin');
    expect(destinationPath('user-1', 'pdf')).toMatch(/^user-1\/[0-9a-z-]+\.pdf$/i);
  });

  it('analyzeVerificationDocuments reports counts and problems', () => {
    const authIdIndex = new Map([['base44-user-1', 'auth-1']]);
    const applicationIds = new Set(['app-uuid-1']);
    const list = [
      { id: UUID_A, owner_id: 'base44-user-1', application_id: 'app-uuid-1', file_uri: 'a.pdf', document_type: 'id' },
      { id: '22222222-2222-4222-8222-222222222222', owner_id: 'ghost', application_id: 'app-uuid-1', file_uri: 'b.pdf', document_type: 'id' },
      { id: '33333333-3333-4333-8333-333333333333', owner_id: 'base44-user-1', application_id: 'missing-app', file_uri: 'c.pdf', document_type: 'id' },
      { id: 'vd_plain', owner_id: 'base44-user-1', application_id: 'app-uuid-1', file_uri: 'd.pdf', document_type: 'id' },
      { id: UUID_A, owner_id: 'base44-user-1', application_id: 'app-uuid-1', file_uri: 'dup.pdf', document_type: 'id' },
      { id: 'x', owner_id: 'u' }, // unmappable
    ];
    const a = analyzeVerificationDocuments(list, { authIdIndex, applicationIds });
    expect(a.version).toBe(VERIF_MIGRATION_VERSION);
    expect(a.count).toBe(6);
    expect(a.mappable).toBe(5);
    expect(a.unmappable).toEqual([{ legacyId: 'x', reason: 'missing-application' }]);
    expect(a.missingOwner.map((x) => x.ownerLegacyId)).toContain('ghost');
    expect(a.missingApplication.map((x) => x.applicationLegacyId)).toContain('missing-app');
    expect(a.remapped.map((x) => x.legacyId)).toContain('vd_plain');
    expect(a.duplicateIds).toEqual([{ id: UUID_A, count: 2 }]);
  });
});
