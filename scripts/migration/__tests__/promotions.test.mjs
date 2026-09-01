import { describe, it, expect } from 'vitest';
import {
  mapProductRow, mapCampaignRow, analyzePromotions,
  PRODUCT_COLUMNS, CAMPAIGN_COLUMNS, PROMOTION_MIGRATION_VERSION,
} from '../lib/promotions.mjs';

const PID = 'aaaaaaaa-1111-4111-8111-111111111111'; // product uuid
const CID = 'bbbbbbbb-1111-4111-8111-111111111111'; // campaign uuid
const OU = '11111111-1111-4111-8111-111111111111'; // business user uuid
const VU = 'cccccccc-1111-4111-8111-111111111111'; // venue uuid
const EU = 'eeeeeeee-1111-4111-8111-111111111111'; // event uuid

describe('mapProductRow', () => {
  const m = mapProductRow({
    id: PID, code: 'boost_event', name: '  Boost  ', description: 'promote', price_zar: '150',
    billing_period: 'per_campaign', features: ['x', 2], limits: 'max 3 days', status: 'active', sort_order: '0',
  });

  it('maps catalog fields, keeps the uuid, coerces numbers, filters non-string features', () => {
    expect(m.ok).toBe(true);
    expect(m.code).toBe('boost_event');
    expect(m.rowId).toBe(PID.toLowerCase());
    expect(m.row).toEqual({
      name: 'Boost', description: 'promote', price_zar: 150, billing_period: 'per_campaign',
      features: ['x'], limits: 'max 3 days', status: 'active', sort_order: 0,
    });
    expect(Object.keys(m.row).sort()).toEqual(PRODUCT_COLUMNS.slice().sort());
  });

  it('requires a code; a non-uuid id → rowId null; unknown status → active', () => {
    expect(mapProductRow({ id: PID }).reason).toBe('missing-code');
    const r = mapProductRow({ id: 'prod_9', code: 'featured_venue', status: 'weird' });
    expect(r.rowId).toBe(null);
    expect(r.row.status).toBe('active');
    expect(r.row.billing_period).toBe('per_campaign');
  });
});

describe('mapCampaignRow', () => {
  const src = {
    id: CID, business_user_id: OU, venue_id: VU, venue_name: 'DROP', event_id: EU, event_name: 'DROP',
    post_id: 'DROP', music_preferences: ['amapiano', 'house'],
    campaign_type: 'boost_event', objective: 'views', budget: '500', price_zar: 150,
    start_date: '2026-06-01', end_date: '2026-06-08',
    target_location: 'Jozi', target_audience: 'students', age_target: '21-30',
    product_code: 'boost_event', product_name: 'DROP', status: 'pending_payment', admin_feedback: null,
    created_date: '2026-05-20T08:00:00.000Z',
  };
  const m = mapCampaignRow(src);

  it('maps 1:1 fields, renames budget, drops post_id/music_preferences/venue_name/event_name/product_name', () => {
    expect(m.ok).toBe(true);
    expect(m.rowId).toBe(CID.toLowerCase());
    expect(m.ownerLegacyId).toBe(OU);
    expect(m.venueLegacyId).toBe(VU);
    expect(m.eventLegacyId).toBe(EU);
    expect(m.productCode).toBe('boost_event');
    expect(m.createdAt).toBe('2026-05-20T08:00:00.000Z');
    expect(m.row).toEqual({
      campaign_type: 'boost_event', objective: 'views', budget_zar: 500, price_zar: 150,
      start_date: '2026-06-01', end_date: '2026-06-08',
      target_location: 'Jozi', target_audience: 'students', age_target: '21-30',
      status: 'pending_payment', admin_feedback: null,
    });
    for (const k of ['post_id', 'music_preferences', 'venue_name', 'event_name', 'product_name', 'business_user_id', 'budget', 'product_code']) {
      expect(m.row).not.toHaveProperty(k);
    }
    expect(Object.keys(m.row).sort()).toEqual(CAMPAIGN_COLUMNS.slice().sort());
  });

  it('requires business_user_id and campaign_type; unknown status → draft; non-uuid id → rowId null', () => {
    expect(mapCampaignRow({ id: CID, campaign_type: 'x' }).reason).toBe('missing-business-user');
    expect(mapCampaignRow({ id: CID, business_user_id: OU }).reason).toBe('missing-campaign-type');
    expect(mapCampaignRow({ id: CID, business_user_id: OU, campaign_type: 'x', status: 'weird' }).row.status).toBe('draft');
    const r = mapCampaignRow({ id: 'camp_7', business_user_id: OU, campaign_type: 'x' });
    expect(r.rowId).toBe(null);
    expect(r.keepUuid).toBe(false);
  });

  it('an ISO datetime in start_date is normalised to the calendar day', () => {
    expect(mapCampaignRow({ id: CID, business_user_id: OU, campaign_type: 'x', start_date: '2026-06-01T00:00:00Z' }).row.start_date).toBe('2026-06-01');
  });
});

describe('analyzePromotions', () => {
  const ctx = {
    authIdIndex: new Map([[OU.toLowerCase(), OU]]),
    venueIds: new Set([VU.toLowerCase()]),
    eventIds: new Set([EU.toLowerCase()]),
  };
  const a = analyzePromotions({
    products: [
      { id: PID, code: 'boost_event', name: 'Boost' },
      { id: 'p2', name: 'no code' }, // unmappable
    ],
    campaigns: [
      { id: CID, business_user_id: OU, campaign_type: 'boost_event', product_code: 'boost_event', venue_id: VU, event_id: EU },
      { id: 'bbbbbbbb-2222-4222-8222-222222222222', business_user_id: 'nope', campaign_type: 'x' },
      { id: 'bbbbbbbb-3333-4333-8333-333333333333', business_user_id: OU, campaign_type: 'x', product_code: 'ghost', venue_id: 'cccccccc-9999-4999-8999-999999999999' },
      { id: 'not-uuid', business_user_id: OU }, // missing campaign_type
    ],
  }, ctx);

  it('reports the counts the runbook needs', () => {
    expect(a.version).toBe(PROMOTION_MIGRATION_VERSION);
    expect(a.products.count).toBe(2);
    expect(a.products.mappable).toBe(1);
    expect(a.products.codes).toEqual(['boost_event']);
    expect(a.campaigns.count).toBe(4);
    expect(a.campaigns.mappable).toBe(3);
    expect(a.campaigns.unmappable).toHaveLength(1); // missing campaign_type
    expect(a.campaigns.missingUser.map((m) => m.ownerLegacyId)).toEqual(['nope']);
    expect(a.campaigns.missingVenue).toHaveLength(1);
    expect(a.campaigns.unknownProductCode.map((m) => m.productCode)).toEqual(['ghost']);
  });
});
