import { describe, it, expect } from 'vitest';
import {
  mapPlanRow, mapBusinessSubscriptionRow, analyzeSubscriptions,
  PLAN_COLUMNS, SUB_COLUMNS, SUBSCRIPTION_MIGRATION_VERSION,
} from '../lib/subscriptions.mjs';

const PID = 'aaaaaaaa-1111-4111-8111-111111111111'; // plan uuid
const SID = 'bbbbbbbb-1111-4111-8111-111111111111'; // subscription uuid
const OU = '11111111-1111-4111-8111-111111111111'; // business user uuid

describe('mapPlanRow', () => {
  const src = {
    id: PID, code: 'pro', name: '  Pro  ', description: 'growth', price_zar: '499',
    billing_period: 'monthly', features: ['a', 'b', 3], max_events: '10', featured_slots: 2,
    analytics_access: true, priority_support: false, status: 'active', sort_order: '1',
  };
  const m = mapPlanRow(src);

  it('maps catalog fields, keeps the uuid, coerces numbers, filters non-string features', () => {
    expect(m.ok).toBe(true);
    expect(m.code).toBe('pro');
    expect(m.rowId).toBe(PID.toLowerCase());
    expect(m.row).toEqual({
      name: 'Pro', description: 'growth', price_zar: 499, billing_period: 'monthly',
      features: ['a', 'b'], max_events: 10, featured_slots: 2,
      analytics_access: true, priority_support: false, status: 'active', sort_order: 1,
    });
    expect(Object.keys(m.row).sort()).toEqual(PLAN_COLUMNS.slice().sort());
  });

  it('requires a known plan code', () => {
    expect(mapPlanRow({ id: PID }).reason).toBe('missing-code');
    expect(mapPlanRow({ id: PID, code: 'enterprise' }).reason).toBe('bad-plan-code:enterprise');
    expect(mapPlanRow({ id: PID, code: 'free' }).ok).toBe(true);
  });

  it('a non-uuid id → rowId null; unknown billing_period → monthly; missing name → the code', () => {
    const r = mapPlanRow({ id: 'plan_free', code: 'free', billing_period: 'weekly' });
    expect(r.rowId).toBe(null);
    expect(r.row.billing_period).toBe('monthly');
    expect(r.row.name).toBe('free');
  });
});

describe('mapBusinessSubscriptionRow', () => {
  const src = {
    id: SID, business_user_id: OU, venue_id: 'DROP', venue_name: 'DROP',
    plan_id: 'legacy-plan-9', plan_code: 'pro',
    status: 'active', started_at: '2026-05-01T00:00:00Z', renews_at: '2026-06-01T00:00:00Z',
    requested_at: '2026-04-20T00:00:00Z', billing_history: [{ date: '2026-05-01', amount: 499 }],
    created_date: '2026-04-19T08:00:00.000Z',
  };
  const m = mapBusinessSubscriptionRow(src);

  it('maps 1:1 fields, keeps the uuid, drops venue_*, carries plan_code raw', () => {
    expect(m.ok).toBe(true);
    expect(m.rowId).toBe(SID.toLowerCase());
    expect(m.ownerLegacyId).toBe(OU);
    expect(m.planCode).toBe('pro');
    expect(m.planLegacyId).toBe('legacy-plan-9');
    expect(m.createdAt).toBe('2026-04-19T08:00:00.000Z');
    expect(m.row).toEqual({
      status: 'active', started_at: '2026-05-01T00:00:00.000Z', renews_at: '2026-06-01T00:00:00.000Z',
      requested_at: '2026-04-20T00:00:00.000Z', billing_history: [{ date: '2026-05-01', amount: 499 }],
    });
    for (const k of ['venue_id', 'venue_name', 'plan_code', 'plan_name', 'business_user_id']) {
      expect(m.row).not.toHaveProperty(k);
    }
    expect(Object.keys(m.row).sort()).toEqual(SUB_COLUMNS.slice().sort());
  });

  it('requires business_user_id; unknown status → requested; non-uuid id → rowId null', () => {
    expect(mapBusinessSubscriptionRow({ id: SID }).reason).toBe('missing-business-user');
    expect(mapBusinessSubscriptionRow({ id: SID, business_user_id: OU, status: 'weird' }).row.status).toBe('requested');
    const r = mapBusinessSubscriptionRow({ id: 'sub_7', business_user_id: OU });
    expect(r.rowId).toBe(null);
    expect(r.row.billing_history).toEqual([]);
  });
});

describe('analyzeSubscriptions', () => {
  const ctx = { authIdIndex: new Map([[OU.toLowerCase(), OU]]) };
  const a = analyzeSubscriptions({
    plans: [
      { id: PID, code: 'pro', name: 'Pro' },
      { id: 'p2', code: 'enterprise', name: 'Ent' }, // bad code
    ],
    subscriptions: [
      { id: SID, business_user_id: OU, plan_code: 'pro' },
      { id: 'bbbbbbbb-2222-4222-8222-222222222222', business_user_id: 'nope', plan_code: 'free' },
      { id: 'bbbbbbbb-3333-4333-8333-333333333333', business_user_id: OU, plan_code: 'legacy' }, // unknown code
      { id: 'not-a-uuid' }, // missing business_user_id
    ],
  }, ctx);

  it('reports the counts the runbook needs', () => {
    expect(a.version).toBe(SUBSCRIPTION_MIGRATION_VERSION);
    expect(a.plans.count).toBe(2);
    expect(a.plans.mappable).toBe(1);
    expect(a.plans.unmappable).toHaveLength(1);
    expect(a.plans.codes).toEqual(['pro']);
    expect(a.subscriptions.count).toBe(4);
    expect(a.subscriptions.mappable).toBe(3);
    expect(a.subscriptions.unmappable).toHaveLength(1);
    expect(a.subscriptions.missingUser.map((m) => m.ownerLegacyId)).toEqual(['nope']);
    expect(a.subscriptions.unknownPlanCode.map((m) => m.planCode)).toEqual(['legacy']);
  });
});
