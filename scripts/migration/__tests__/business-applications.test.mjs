import { describe, it, expect } from 'vitest';
import {
  mapBusinessApplicationRow, analyzeBusinessApplications,
  BIZAPP_COLUMNS, BIZAPP_MIGRATION_VERSION,
} from '../lib/business-applications.mjs';

const AU = 'aaaaaaaa-1111-4111-8111-111111111111'; // application uuid
const OU = '11111111-1111-4111-8111-111111111111'; // owner uuid
const VU = 'cccccccc-1111-4111-8111-111111111111'; // venue uuid

describe('mapBusinessApplicationRow', () => {
  const src = {
    id: AU, owner_id: OU, owner_name: 'Owner', owner_email: 'o@x.z',
    business_name: '  Skyline Co  ', trading_name: 'Skyline', business_type: 'brand',
    registration_number: 'RN1', vat_number: 'VAT1', contact_email: 'c@x.z', contact_phone: '082',
    description: 'rooftop', logo_url: 'https://media.base44.com/l.png',
    address: 'DROP', city: 'DROP', website: 'DROP', social_links: { x: 1 },
    representative_name: 'DROP', license_number: 'DROP', category: 'DROP', cover_url: 'DROP', photos: ['DROP'],
    status: 'submitted', admin_feedback: 'looks good', liquor_license: true,
    reviewed_by: 'admin', submitted_at: '2026-05-01T10:00:00Z', reviewed_at: '2026-05-02T10:00:00Z',
    venue_id: VU, created_date: '2026-04-01T08:00:00.000Z',
  };
  const m = mapBusinessApplicationRow(src);

  it('maps identity + application fields, preserves the uuid, drops write-only fields', () => {
    expect(m.ok).toBe(true);
    expect(m.appId).toBe(AU.toLowerCase());
    expect(m.keepUuid).toBe(true);
    expect(m.ownerLegacyId).toBe(OU);
    expect(m.venueLegacyId).toBe(VU);
    expect(m.reviewedBy).toBe('admin');
    expect(m.business).toEqual({
      legal_name: 'Skyline Co', trading_name: 'Skyline', business_type: 'brand',
      registration_number: 'RN1', vat_number: 'VAT1', contact_email: 'c@x.z',
      contact_phone: '082', description: 'rooftop', logo_path: 'https://media.base44.com/l.png',
    });
    expect(m.app).toEqual({ status: 'submitted', liquor_license: true, admin_feedback: 'looks good' });
    expect(Object.keys(m.app).sort()).toEqual(BIZAPP_COLUMNS.slice().sort());
    expect(m.isOpen).toBe(true);
    expect(m.createdAt).toBe('2026-04-01T08:00:00.000Z');
    // no dropped keys leaked
    for (const k of ['address', 'website', 'social_links', 'representative_name', 'photos', 'city']) {
      expect(m.business).not.toHaveProperty(k);
      expect(m.app).not.toHaveProperty(k);
    }
  });

  it('unknown status → draft; missing business_type → other; terminal status → not open', () => {
    expect(mapBusinessApplicationRow({ id: AU, owner_id: OU, status: 'weird' }).app.status).toBe('draft');
    expect(mapBusinessApplicationRow({ id: AU, owner_id: OU }).business.business_type).toBe('other');
    expect(mapBusinessApplicationRow({ id: AU, owner_id: OU, status: 'approved' }).isOpen).toBe(false);
    expect(mapBusinessApplicationRow({ id: AU, owner_id: OU, status: 'rejected' }).isOpen).toBe(false);
    expect(mapBusinessApplicationRow({ id: AU, owner_id: OU, status: 'submitted' }).isOpen).toBe(true);
  });

  it('requires owner_id; a non-uuid id → appId null', () => {
    expect(mapBusinessApplicationRow({ id: AU }).reason).toBe('missing-owner');
    const r = mapBusinessApplicationRow({ id: 'app-9', owner_id: OU });
    expect(r.keepUuid).toBe(false);
    expect(r.appId).toBe(null);
  });
});

describe('analyzeBusinessApplications', () => {
  const ctx = {
    authIdIndex: new Map([[OU.toLowerCase(), OU]]),
    venueIds: new Set([VU.toLowerCase()]),
  };
  const a = analyzeBusinessApplications([
    { id: AU, owner_id: OU, status: 'submitted', venue_id: VU },
    { id: 'aaaaaaaa-2222-4222-8222-222222222222', owner_id: 'nope', status: 'draft' },
    { id: 'aaaaaaaa-3333-4333-8333-333333333333', owner_id: OU, status: 'draft', venue_id: 'cccccccc-9999-4999-8999-999999999999' },
    { id: 'aaaaaaaa-4444-4444-8444-444444444444', owner_id: OU, status: 'approved' },
    { id: 'not-uuid', owner_id: OU },
    { owner_id: null },
  ], ctx);

  it('reports the counts the runbook needs', () => {
    expect(a.version).toBe(BIZAPP_MIGRATION_VERSION);
    expect(a.count).toBe(6);
    expect(a.mappable).toBe(5);
    expect(a.open).toBe(4); // 4 of the 5 mappable are non-terminal
    expect(a.unmappable).toHaveLength(1);
    expect(a.missingOwner.map((m) => m.ownerLegacyId)).toEqual(['nope']);
    expect(a.missingVenue).toHaveLength(1);
    expect(a.remapped.map((r) => r.legacyId)).toEqual(['not-uuid']);
    // OU has 3 open apps (AU submitted, ...3333 draft, not-uuid draft) → duplicate-open owner
    expect(a.duplicateOpenOwners.map((d) => d.owner)).toContain(OU.toLowerCase());
  });
});
