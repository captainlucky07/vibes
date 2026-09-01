import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapVenueRow, migrateVenueOne } from '../lib/venues.mjs';
import {
  mapPlanRow, mapBusinessSubscriptionRow, migratePlanOne,
  migrateBusinessSubscriptionOne, loadPlanIdByCode,
} from '../lib/subscriptions.mjs';
import { reconcileSubscriptions } from '../lib/reconcile-subscriptions.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);

describe.skipIf(!canRun)('Phase 1 Step 17 — subscriptions migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  async function seedUser() {
    const src = { id: crypto.randomUUID(), email: `sub_${rid()}@vibes.test`, display_name: 'Sub' };
    const { plan } = mapUser(src);
    await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    return plan.authId;
  }
  async function seedOwnerWithBusiness() {
    const ownerId = await seedUser();
    await migrateVenueOne(admin, mapVenueRow({ id: crypto.randomUUID(), name: `V ${rid()}`, city: 'JHB', owner_id: ownerId }), {
      apply: true, authIdIndex: await listAuthIdIndex(admin), businessByOwner: new Map(),
    });
    const { data } = await admin.from('business_members').select('business_id').eq('user_id', ownerId).eq('role', 'business_owner').single();
    return { ownerId, businessId: data.business_id };
  }
  const subCtx = async () => ({
    apply: true,
    authIdIndex: await listAuthIdIndex(admin),
    planIdByCode: await loadPlanIdByCode(admin),
    seenBusinesses: new Set(),
  });

  it('plan upsert on `code`: updates the seed row (keeps its id), inserts a fresh one; idempotent', async () => {
    // seed already has code 'pro' — this should be an update, keeping the seed's id
    const { data: before } = await admin.from('subscription_plans').select('id').eq('code', 'pro').single();
    const up = await migratePlanOne(admin, mapPlanRow({ id: crypto.randomUUID(), code: 'pro', name: 'Pro Plus', price_zar: 599, sort_order: 1 }), { apply: true });
    expect(up.action).toBe('updated');
    const { data: after } = await admin.from('subscription_plans').select('id, name, price_zar').eq('code', 'pro').single();
    expect(after.id).toBe(before.id);          // id preserved
    expect(after.name).toBe('Pro Plus');
    expect(Number(after.price_zar)).toBe(599);

    // a code with no existing row → fresh insert, preserving the Base44 uuid
    await admin.from('business_subscriptions').delete().in('plan_id',
      (await admin.from('subscription_plans').select('id').eq('code', 'premium')).data?.map((r) => r.id) ?? []);
    await admin.from('subscription_plans').delete().eq('code', 'premium');
    const premiumId = crypto.randomUUID();
    const ins = await migratePlanOne(admin, mapPlanRow({ id: premiumId, code: 'premium', name: 'Premium', price_zar: 999, sort_order: 2 }), { apply: true });
    expect(ins.action).toBe('created');
    const { data: prem } = await admin.from('subscription_plans').select('id').eq('code', 'premium').single();
    expect(prem.id).toBe(premiumId);

    // idempotent
    const again = await migratePlanOne(admin, mapPlanRow({ id: premiumId, code: 'premium', name: 'Premium', price_zar: 999, sort_order: 2 }), { apply: true });
    expect(again.action).toBe('unchanged');
  });

  it('subscription: resolves business_user_id → business_id, plan_code → plan_id; preserves uuid; idempotent + drift', async () => {
    const { ownerId, businessId } = await seedOwnerWithBusiness();
    await migratePlanOne(admin, mapPlanRow({ id: crypto.randomUUID(), code: 'premium', name: 'Premium', price_zar: 999 }), { apply: true });
    const subId = crypto.randomUUID();
    const src = {
      id: subId, business_user_id: ownerId, venue_id: 'DROP', plan_id: 'legacy-9', plan_code: 'premium',
      status: 'requested', requested_at: '2026-05-10T00:00:00Z', billing_history: [{ date: '2026-05-10', amount: 999 }],
      created_date: '2026-05-09T09:00:00.000Z',
    };
    const r = await migrateBusinessSubscriptionOne(admin, mapBusinessSubscriptionRow(src), await subCtx());
    expect(r.action).toBe('created');
    expect(r.rowId).toBe(subId);
    expect(r.businessId).toBe(businessId);

    const { data: row } = await admin.from('business_subscriptions').select('*, subscription_plans(code)').eq('id', subId).single();
    expect(row.business_id).toBe(businessId);
    expect(row.subscription_plans.code).toBe('premium'); // plan_id resolved by code
    expect(row.status).toBe('requested');
    expect(new Date(row.created_at).getTime()).toBe(Date.parse('2026-05-09T09:00:00.000Z'));

    const again = await migrateBusinessSubscriptionOne(admin, mapBusinessSubscriptionRow(src), await subCtx());
    expect(again.action).toBe('unchanged');

    await admin.from('business_subscriptions').update({ status: 'cancelled' }).eq('id', subId);
    const drift = await migrateBusinessSubscriptionOne(admin, mapBusinessSubscriptionRow(src), await subCtx());
    expect(drift.action).toBe('updated');
    const { data: fixed } = await admin.from('business_subscriptions').select('status').eq('id', subId).single();
    expect(fixed.status).toBe('requested');
  });

  it('unresolved user → skipped(user-unresolved); resolved user w/ no business → skipped(no-business); unknown plan → skipped(plan-unresolved)', async () => {
    const noUser = await migrateBusinessSubscriptionOne(
      admin, mapBusinessSubscriptionRow({ id: crypto.randomUUID(), business_user_id: crypto.randomUUID(), plan_code: 'free' }), await subCtx());
    expect(noUser.action).toBe('skipped(user-unresolved)');

    const bareUser = await seedUser(); // no venue / business
    const noBiz = await migrateBusinessSubscriptionOne(
      admin, mapBusinessSubscriptionRow({ id: crypto.randomUUID(), business_user_id: bareUser, plan_code: 'free' }), await subCtx());
    expect(noBiz.action).toBe('skipped(no-business)');

    const { ownerId } = await seedOwnerWithBusiness();
    const badPlan = await migrateBusinessSubscriptionOne(
      admin, mapBusinessSubscriptionRow({ id: crypto.randomUUID(), business_user_id: ownerId, plan_code: 'legacy_gold' }), await subCtx());
    expect(badPlan.action).toBe('skipped(plan-unresolved)');
  });

  it('one subscription per business — a second (older) export row is skipped(superseded)', async () => {
    const { ownerId } = await seedOwnerWithBusiness();
    const c = await subCtx(); // shared seenBusinesses
    const newer = await migrateBusinessSubscriptionOne(admin, mapBusinessSubscriptionRow({
      id: crypto.randomUUID(), business_user_id: ownerId, plan_code: 'pro', status: 'requested', created_date: '2026-05-02T00:00:00Z',
    }), c);
    const older = await migrateBusinessSubscriptionOne(admin, mapBusinessSubscriptionRow({
      id: crypto.randomUUID(), business_user_id: ownerId, plan_code: 'free', status: 'cancelled', created_date: '2026-05-01T00:00:00Z',
    }), c);
    expect(newer.action).toBe('created');
    expect(older.action).toBe('skipped(superseded)');
    const { count } = await admin.from('business_subscriptions').select('*', { count: 'exact', head: true }).eq('business_id', newer.businessId);
    expect(count).toBe(1);
  });

  it('dry-run writes nothing', async () => {
    const { ownerId } = await seedOwnerWithBusiness();
    const subId = crypto.randomUUID();
    const c = { ...(await subCtx()), apply: false };
    const r = await migrateBusinessSubscriptionOne(admin, mapBusinessSubscriptionRow({
      id: subId, business_user_id: ownerId, plan_code: 'pro',
    }), c);
    expect(r.action).toBe('would-create');
    const { data } = await admin.from('business_subscriptions').select('id').eq('id', subId).maybeSingle();
    expect(data).toBe(null);
  });

  it('reconcileSubscriptions: clean batch passes; injected drift is reported, not fixed', async () => {
    const { ownerId } = await seedOwnerWithBusiness();
    const subId = crypto.randomUUID();
    const exp = {
      plans: [{ id: crypto.randomUUID(), code: 'pro', name: 'Pro', price_zar: 499, sort_order: 1 }],
      subscriptions: [{
        id: subId, business_user_id: ownerId, plan_code: 'pro', status: 'requested',
        requested_at: '2026-05-11T00:00:00Z', created_date: '2026-05-10T09:00:00.000Z',
      }],
    };
    await migratePlanOne(admin, mapPlanRow(exp.plans[0]), { apply: true });
    await migrateBusinessSubscriptionOne(admin, mapBusinessSubscriptionRow(exp.subscriptions[0]), await subCtx());

    const clean = await reconcileSubscriptions(admin, exp);
    expect(clean.subscriptions.pass).toBe(true);

    await admin.from('business_subscriptions').update({ status: 'active' }).eq('id', subId);
    const drifted = await reconcileSubscriptions(admin, exp);
    expect(drifted.subscriptions.pass).toBe(false);
    expect(drifted.subscriptions.discrepancies.fieldMismatches.some((m) => m.legacyId === subId && m.field === 'status')).toBe(true);
    const { data: still } = await admin.from('business_subscriptions').select('status').eq('id', subId).single();
    expect(still.status).toBe('active'); // read-only — not repaired
  });

  it('MIGRATION_TARGET gate: only local | staging', async () => {
    const { loadConfig } = await import('../lib/config.mjs');
    const saved = process.env.MIGRATION_TARGET;
    process.env.MIGRATION_TARGET = 'production';
    expect(() => loadConfig({ apply: true })).toThrow(/MIGRATION_TARGET/);
    process.env.MIGRATION_TARGET = 'staging';
    expect(() => loadConfig({ apply: true })).not.toThrow();
    if (saved === undefined) delete process.env.MIGRATION_TARGET; else process.env.MIGRATION_TARGET = saved;
  });
});
