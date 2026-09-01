import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapVenueRow, migrateVenueOne } from '../lib/venues.mjs';
import { loadVenueIds } from '../lib/events.mjs';
import { loadEventIds } from '../lib/artists.mjs';
import {
  mapProductRow, mapCampaignRow, migrateProductOne, migrateCampaignOne, loadProductIdByCode,
} from '../lib/promotions.mjs';
import { reconcilePromotions } from '../lib/reconcile-promotions.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);

describe.skipIf(!canRun)('Phase 1 Step 18 — promotions migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  async function seedUser() {
    const src = { id: crypto.randomUUID(), email: `pr_${rid()}@vibes.test`, display_name: 'Pr' };
    const { plan } = mapUser(src);
    await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    return plan.authId;
  }
  async function seedOwnerWithBusiness() {
    const ownerId = await seedUser();
    const vr = await migrateVenueOne(admin, mapVenueRow({ id: crypto.randomUUID(), name: `V ${rid()}`, city: 'JHB', owner_id: ownerId }), {
      apply: true, authIdIndex: await listAuthIdIndex(admin), businessByOwner: new Map(),
    });
    const { data } = await admin.from('business_members').select('business_id').eq('user_id', ownerId).eq('role', 'business_owner').single();
    return { ownerId, businessId: data.business_id, venueId: vr.venueId };
  }
  const campCtx = async () => ({
    apply: true,
    authIdIndex: await listAuthIdIndex(admin),
    venueIds: await loadVenueIds(admin),
    eventIds: await loadEventIds(admin),
    productIdByCode: await loadProductIdByCode(admin),
  });

  it('product upsert on `code`: updates the seed row (keeps its id), inserts a fresh one; idempotent', async () => {
    const { data: before } = await admin.from('promotion_products').select('id').eq('code', 'boost_event').single();
    const up = await migrateProductOne(admin, mapProductRow({ id: crypto.randomUUID(), code: 'boost_event', name: 'Boost X', price_zar: 175, sort_order: 0 }), { apply: true });
    expect(up.action).toBe('updated');
    const { data: after } = await admin.from('promotion_products').select('id, name, price_zar').eq('code', 'boost_event').single();
    expect(after.id).toBe(before.id);
    expect(after.name).toBe('Boost X');
    expect(Number(after.price_zar)).toBe(175);

    const code = `push_${rid()}`;
    const pid = crypto.randomUUID();
    const ins = await migrateProductOne(admin, mapProductRow({ id: pid, code, name: 'Push', price_zar: 90 }), { apply: true });
    expect(ins.action).toBe('created');
    const { data: fresh } = await admin.from('promotion_products').select('id').eq('code', code).single();
    expect(fresh.id).toBe(pid);
    const again = await migrateProductOne(admin, mapProductRow({ id: pid, code, name: 'Push', price_zar: 90 }), { apply: true });
    expect(again.action).toBe('unchanged');
  });

  it('campaign: resolves business_user_id → business_id, product_code → product_id, budget → budget_zar; uuid preserved; idempotent + drift', async () => {
    const { ownerId, businessId, venueId } = await seedOwnerWithBusiness();
    const campId = crypto.randomUUID();
    const src = {
      id: campId, business_user_id: ownerId, venue_id: venueId, venue_name: 'DROP', post_id: 'DROP',
      music_preferences: ['house'], campaign_type: 'boost_event', objective: 'views', budget: 600,
      product_code: 'boost_event', product_name: 'DROP', status: 'pending_payment',
      start_date: '2026-07-01', end_date: '2026-07-05', created_date: '2026-06-20T09:00:00.000Z',
    };
    const r = await migrateCampaignOne(admin, mapCampaignRow(src), await campCtx());
    expect(r.action).toBe('created');
    expect(r.rowId).toBe(campId);
    expect(r.businessId).toBe(businessId);

    const { data: row } = await admin.from('campaigns').select('*, promotion_products(code), venues(id)').eq('id', campId).single();
    expect(row.business_id).toBe(businessId);
    expect(row.venue_id).toBe(venueId);
    expect(row.promotion_products.code).toBe('boost_event'); // product_id resolved by code
    expect(Number(row.budget_zar)).toBe(600);                // budget → budget_zar
    expect(row.status).toBe('pending_payment');
    expect(row).not.toHaveProperty('post_id');
    expect(new Date(row.created_at).getTime()).toBe(Date.parse('2026-06-20T09:00:00.000Z'));

    const again = await migrateCampaignOne(admin, mapCampaignRow(src), await campCtx());
    expect(again.action).toBe('unchanged');

    await admin.from('campaigns').update({ status: 'draft' }).eq('id', campId);
    const drift = await migrateCampaignOne(admin, mapCampaignRow(src), await campCtx());
    expect(drift.action).toBe('updated');
    const { data: fixed } = await admin.from('campaigns').select('status').eq('id', campId).single();
    expect(fixed.status).toBe('pending_payment');
  });

  it('unresolved user → skipped(user-unresolved); resolved user w/ no business → skipped(no-business); unknown venue/product → null + note', async () => {
    const noUser = await migrateCampaignOne(
      admin, mapCampaignRow({ id: crypto.randomUUID(), business_user_id: crypto.randomUUID(), campaign_type: 'boost_event' }), await campCtx());
    expect(noUser.action).toBe('skipped(user-unresolved)');

    const bareUser = await seedUser();
    const noBiz = await migrateCampaignOne(
      admin, mapCampaignRow({ id: crypto.randomUUID(), business_user_id: bareUser, campaign_type: 'boost_event' }), await campCtx());
    expect(noBiz.action).toBe('skipped(no-business)');

    const { ownerId } = await seedOwnerWithBusiness();
    const r = await migrateCampaignOne(admin, mapCampaignRow({
      id: crypto.randomUUID(), business_user_id: ownerId, campaign_type: 'brand_campaign',
      venue_id: crypto.randomUUID(), product_code: 'ghost_product',
    }), await campCtx());
    expect(r.action).toBe('created');
    expect(r.venueId).toBe(null);
    expect(r.productId).toBe(null);
    expect(r.notes.join(' ')).toMatch(/venue .* null/);
    expect(r.notes.join(' ')).toMatch(/product_code .* null/);
  });

  it('dry-run writes nothing', async () => {
    const { ownerId } = await seedOwnerWithBusiness();
    const campId = crypto.randomUUID();
    const c = { ...(await campCtx()), apply: false };
    const r = await migrateCampaignOne(admin, mapCampaignRow({
      id: campId, business_user_id: ownerId, campaign_type: 'boost_event',
    }), c);
    expect(r.action).toBe('would-create');
    const { data } = await admin.from('campaigns').select('id').eq('id', campId).maybeSingle();
    expect(data).toBe(null);
  });

  it('reconcilePromotions: clean batch passes; injected drift is reported, not fixed', async () => {
    const { ownerId } = await seedOwnerWithBusiness();
    const campId = crypto.randomUUID();
    const exp = {
      products: [{ id: crypto.randomUUID(), code: 'boost_event', name: 'Boost X', price_zar: 175, sort_order: 0 }],
      campaigns: [{
        id: campId, business_user_id: ownerId, campaign_type: 'boost_event', objective: 'views',
        budget: 300, status: 'draft', created_date: '2026-06-21T09:00:00.000Z',
      }],
    };
    await migrateProductOne(admin, mapProductRow(exp.products[0]), { apply: true });
    await migrateCampaignOne(admin, mapCampaignRow(exp.campaigns[0]), await campCtx());

    const clean = await reconcilePromotions(admin, exp);
    expect(clean.campaigns.pass).toBe(true);

    await admin.from('campaigns').update({ status: 'active' }).eq('id', campId);
    const drifted = await reconcilePromotions(admin, exp);
    expect(drifted.campaigns.pass).toBe(false);
    expect(drifted.campaigns.discrepancies.fieldMismatches.some((m) => m.legacyId === campId && m.field === 'status')).toBe(true);
    const { data: still } = await admin.from('campaigns').select('status').eq('id', campId).single();
    expect(still.status).toBe('active');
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
