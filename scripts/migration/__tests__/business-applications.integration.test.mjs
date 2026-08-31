import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers, listAuthIdIndex } from '../lib/supabase-admin.mjs';
import { migrateOne } from '../lib/migrate.mjs';
import { mapVenueRow, migrateVenueOne } from '../lib/venues.mjs';
import { loadVenueIds } from '../lib/events.mjs';
import {
  mapBusinessApplicationRow, migrateBusinessApplicationOne,
} from '../lib/business-applications.mjs';
import { reconcileBusinessApplications } from '../lib/reconcile-business-applications.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;
const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);
const rid = () => Math.random().toString(36).slice(2, 9);

describe.skipIf(!canRun)('Phase 1 Step 14B — business-applications migration (local stack)', () => {
  let admin;
  let adminUserId;
  beforeAll(async () => {
    admin = adminClient(URL, SVC);
    // a platform admin for the reviewed_by → reviewer_id mapping
    const src = { id: crypto.randomUUID(), email: `ba_adm_${rid()}@vibes.test`, display_name: 'Adm', role: 'admin' };
    const { plan } = mapUser(src);
    await migrateOne(admin, plan, { apply: true, confirmAdmins: true, existingByEmail: await listAllAuthUsers(admin) });
    adminUserId = plan.authId;
  });

  async function seedOwner() {
    const src = { id: crypto.randomUUID(), email: `ba_o_${rid()}@vibes.test`, display_name: 'Owner' };
    const { plan } = mapUser(src);
    await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    return plan.authId;
  }
  async function seedVenueFor(ownerId) {
    const vr = await migrateVenueOne(admin, mapVenueRow({ id: crypto.randomUUID(), name: `V ${rid()}`, city: 'JHB', owner_id: ownerId }), {
      apply: true, authIdIndex: await listAuthIdIndex(admin), businessByOwner: new Map(),
    });
    return vr.venueId;
  }
  const ctx = async () => ({
    apply: true,
    authIdIndex: await listAuthIdIndex(admin),
    venueIds: await loadVenueIds(admin),
    adminUserId,
    seenOpenBusinesses: new Set(),
  });

  it('bootstraps a business + owner membership, preserves the app UUID, idempotent + drift', async () => {
    const ownerId = await seedOwner();
    const appId = crypto.randomUUID();
    const src = {
      id: appId, owner_id: ownerId, business_name: `Skyline ${rid()}`, business_type: 'brand',
      contact_email: 'c@x.z', status: 'submitted', admin_feedback: 'ok', liquor_license: true,
      reviewed_by: 'admin', created_date: '2026-04-01T08:00:00.000Z',
      address: 'DROP', website: 'DROP',
    };
    const r = await migrateBusinessApplicationOne(admin, mapBusinessApplicationRow(src), await ctx());
    expect(r.action).toBe('created');
    expect(r.rowId).toBe(appId); // uuid preserved

    const { data: app } = await admin.from('business_applications').select('*').eq('id', appId).single();
    expect(app.status).toBe('submitted');
    expect(app.liquor_license).toBe(true);
    expect(app.admin_feedback).toBe('ok');
    expect(app.reviewer_id).toBe(adminUserId);       // 'admin' string mapped
    expect(new Date(app.created_at).getTime()).toBe(Date.parse('2026-04-01T08:00:00.000Z'));

    const { data: mem } = await admin.from('business_members')
      .select('role').eq('user_id', ownerId).eq('business_id', app.business_id);
    expect(mem).toEqual([{ role: 'business_owner' }]);
    const { data: biz } = await admin.from('businesses').select('legal_name, business_type').eq('id', app.business_id).single();
    expect(biz.business_type).toBe('brand');
    expect(biz.legal_name).toMatch(/^Skyline /);

    // idempotent: re-run → unchanged
    const again = await migrateBusinessApplicationOne(admin, mapBusinessApplicationRow(src), await ctx());
    expect(again.action).toBe('unchanged');

    // drift: change a field in the DB, re-run → updated
    await admin.from('business_applications').update({ admin_feedback: 'STALE' }).eq('id', appId);
    const drift = await migrateBusinessApplicationOne(admin, mapBusinessApplicationRow(src), await ctx());
    expect(drift.action).toBe('updated');
    const { data: fixed } = await admin.from('business_applications').select('admin_feedback').eq('id', appId).single();
    expect(fixed.admin_feedback).toBe('ok');
  });

  it('reuses an existing (createVenue-style) business and resolves venue_id', async () => {
    const ownerId = await seedOwner();
    const venueId = await seedVenueFor(ownerId); // migrateVenueOne synthesises businesses + owner membership
    const { data: memBefore } = await admin.from('business_members').select('business_id').eq('user_id', ownerId).single();

    const src = {
      id: crypto.randomUUID(), owner_id: ownerId, business_name: `Real ${rid()}`, business_type: 'promotion',
      status: 'draft', venue_id: venueId,
    };
    const r = await migrateBusinessApplicationOne(admin, mapBusinessApplicationRow(src), await ctx());
    expect(r.action).toBe('created');
    expect(r.businessId).toBe(memBefore.business_id); // reused, not bootstrapped
    const { data: app } = await admin.from('business_applications').select('venue_id').eq('id', src.id).single();
    expect(app.venue_id).toBe(venueId);
  });

  it('unresolved owner → skipped; unresolved venue → venue_id null + note', async () => {
    const skip = await migrateBusinessApplicationOne(
      admin, mapBusinessApplicationRow({ id: crypto.randomUUID(), owner_id: crypto.randomUUID(), status: 'draft' }), await ctx());
    expect(skip.action).toBe('skipped(owner-unresolved)');

    const ownerId = await seedOwner();
    const r = await migrateBusinessApplicationOne(
      admin, mapBusinessApplicationRow({ id: crypto.randomUUID(), owner_id: ownerId, status: 'draft', venue_id: crypto.randomUUID() }), await ctx());
    expect(r.action).toBe('created');
    expect(r.notes.join(' ')).toMatch(/venue .* not migrated — venue_id null/);
  });

  it('a second open application for the same business is deduplicated', async () => {
    const ownerId = await seedOwner();
    const c = await ctx(); // shared seenOpenBusinesses across the two calls
    const a = await migrateBusinessApplicationOne(admin, mapBusinessApplicationRow({
      id: crypto.randomUUID(), owner_id: ownerId, business_name: `D ${rid()}`, status: 'draft', created_date: '2026-04-02T00:00:00Z',
    }), c);
    const b = await migrateBusinessApplicationOne(admin, mapBusinessApplicationRow({
      id: crypto.randomUUID(), owner_id: ownerId, status: 'submitted', created_date: '2026-04-01T00:00:00Z',
    }), c);
    expect(a.action).toBe('created');
    expect(b.action).toBe('skipped(duplicate-open)');
    const { data: apps } = await admin.from('business_applications').select('id').eq('business_id', a.businessId).not('status', 'in', '(approved,rejected)');
    expect(apps).toHaveLength(1);
  });

  it('reconcileBusinessApplications: clean batch passes; injected drift is reported, not fixed', async () => {
    const ownerId = await seedOwner();
    const appId = crypto.randomUUID();
    const exportList = [{
      id: appId, owner_id: ownerId, business_name: `Rec ${rid()}`, business_type: 'club',
      status: 'submitted', liquor_license: false, created_date: '2026-04-03T09:00:00.000Z',
    }];
    await migrateBusinessApplicationOne(admin, mapBusinessApplicationRow(exportList[0]), await ctx());

    const clean = await reconcileBusinessApplications(admin, exportList);
    expect(clean.pass).toBe(true);

    await admin.from('business_applications').update({ status: 'more_info' }).eq('id', appId);
    const drifted = await reconcileBusinessApplications(admin, exportList);
    expect(drifted.pass).toBe(false);
    expect(drifted.discrepancies.fieldMismatches.some((m) => m.legacyId === appId && m.field === 'status')).toBe(true);
    const { data: still } = await admin.from('business_applications').select('status').eq('id', appId).single();
    expect(still.status).toBe('more_info'); // read-only — not repaired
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
