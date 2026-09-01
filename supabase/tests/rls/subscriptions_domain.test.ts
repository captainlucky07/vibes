/**
 * Phase 1 Step 17 — Subscriptions, DB-level RLS proofs (migration 0017, unchanged).
 *
 *   subscription_plans      : public SELECT; ALL write = is_admin()
 *   business_subscriptions  : SELECT = admin | member; INSERT = business_owner AND
 *                             status='requested'; UPDATE USING = owner|admin,
 *                             CHECK restricts owner to status in requested|cancelled;
 *                             DELETE = admin. `business_subscriptions_one_active`
 *                             is unique on business_id where status in
 *                             (active,trialing,past_due). No guard trigger.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected,
  U, BIZ1, BIZ2,
} from './helpers';

let db: PGlite;
let proPlan: string;
let freePlan: string;
beforeAll(async () => {
  db = await freshDb();
  const p = await act(db, asService, `select id, code from public.subscription_plans order by code`);
  freePlan = p.rows.find((r: { code: string }) => r.code === 'free').id;
  proPlan = p.rows.find((r: { code: string }) => r.code === 'pro').id;
}, 60_000);
afterAll(async () => { await db?.close?.(); });

describe('subscription_plans — public read, admin write', () => {
  it('anyone (even anon) can read the catalog', async () => {
    const anon = await act(db, asAnon, `select count(*)::int n from public.subscription_plans`);
    expect(anon.rows[0].n).toBeGreaterThanOrEqual(2);
    const user = await act(db, asUser(U.normal), `select code from public.subscription_plans`);
    expect(user.rows.map((r: { code: string }) => r.code)).toEqual(expect.arrayContaining(['free', 'pro']));
  });

  it('a non-admin cannot update a plan; an admin can', async () => {
    await expectZeroAffected(
      act(db, asUser(U.owner1), `update public.subscription_plans set price_zar = 1 where id = $1`, [proPlan]),
    );
    const adm = await act(db, asUser(U.admin), `update public.subscription_plans set price_zar = 550 where id = $1`, [proPlan]);
    expect(adm.affectedRows).toBe(1);
  });

  it('a non-admin cannot insert or delete a plan', async () => {
    await expectRejected(
      act(db, asUser(U.owner1), `insert into public.subscription_plans (code, name) values ('premium','X')`),
      /row-level security/i,
    );
    await expectZeroAffected(
      act(db, asUser(U.owner1), `delete from public.subscription_plans where id = $1`, [freePlan]),
    );
  });
});

describe('business_subscriptions — ownership', () => {
  it('a business owner can create a requested subscription for their business', async () => {
    const r = await act(db, asUser(U.owner1),
      `insert into public.business_subscriptions (business_id, plan_id, status) values ($1,$2,'requested') returning id`,
      [BIZ1, proPlan]);
    expect(r.rows).toHaveLength(1);
  });

  it('a non-owner (business_staff) cannot create one', async () => {
    await expectRejected(
      act(db, asUser(U.staff1),
        `insert into public.business_subscriptions (business_id, plan_id, status) values ($1,$2,'requested')`,
        [BIZ1, proPlan]),
      /row-level security/i,
    );
  });

  it('an owner cannot create one for a DIFFERENT business', async () => {
    await expectRejected(
      act(db, asUser(U.owner1),
        `insert into public.business_subscriptions (business_id, plan_id, status) values ($1,$2,'requested')`,
        [BIZ2, proPlan]),
      /row-level security/i,
    );
  });

  it('an owner cannot create one already `active` (must be requested)', async () => {
    await expectRejected(
      act(db, asUser(U.owner2),
        `insert into public.business_subscriptions (business_id, plan_id, status) values ($1,$2,'active')`,
        [BIZ2, proPlan]),
      /row-level security/i,
    );
  });

  it('anon cannot create one (table grant)', async () => {
    await expectRejected(
      act(db, asAnon,
        `insert into public.business_subscriptions (business_id, plan_id, status) values ($1,$2,'requested')`,
        [BIZ1, proPlan]),
      /permission denied|row-level security/i,
    );
  });
});

describe('business_subscriptions — read isolation', () => {
  beforeAll(async () => {
    await act(db, asService,
      `insert into public.business_subscriptions (id, business_id, plan_id, status) values
        ('11111111-0000-0000-0000-0000000000c1', $1, $3, 'active'),
        ('11111111-0000-0000-0000-0000000000c2', $2, $3, 'requested')`,
      [BIZ1, BIZ2, proPlan]);
  });

  it('the owner and a member see their business subscription; a stranger does not', async () => {
    const owner = await act(db, asUser(U.owner1), `select status from public.business_subscriptions where business_id = $1`, [BIZ1]);
    expect(owner.rows.map((r: { status: string }) => r.status)).toContain('active');
    const staff = await act(db, asUser(U.staff1), `select status from public.business_subscriptions where business_id = $1`, [BIZ1]);
    expect(staff.rows.length).toBeGreaterThanOrEqual(1); // business_staff is still a member
    const stranger = await act(db, asUser(U.normal), `select id from public.business_subscriptions`);
    expect(stranger.rows).toHaveLength(0);
  });

  it('owner2 cannot see BIZ1’s subscription; an admin sees all', async () => {
    const o2 = await act(db, asUser(U.owner2), `select id from public.business_subscriptions where business_id = $1`, [BIZ1]);
    expect(o2.rows).toHaveLength(0);
    const adm = await act(db, asUser(U.admin), `select count(*)::int n from public.business_subscriptions`);
    expect(adm.rows[0].n).toBeGreaterThanOrEqual(2);
  });
});

describe('business_subscriptions — update / delete', () => {
  it('an owner may set status to requested / cancelled, but NOT active', async () => {
    const s = await act(db, asService,
      `insert into public.business_subscriptions (business_id, plan_id, status) values ($1,$2,'requested') returning id`, [BIZ1, freePlan]);
    const id = s.rows[0].id;
    const ok = await act(db, asUser(U.owner1), `update public.business_subscriptions set status = 'cancelled' where id = $1`, [id]);
    expect(ok.affectedRows).toBe(1);
    // the CHECK clause blocks a self-activation
    await expectRejected(
      act(db, asUser(U.owner1), `update public.business_subscriptions set status = 'active' where id = $1`, [id]),
      /row-level security|new row violates/i,
    );
  });

  it('an admin can activate a subscription; a non-owner cannot update', async () => {
    const s = await act(db, asService,
      `insert into public.business_subscriptions (business_id, plan_id, status) values ($1,$2,'requested') returning id`, [BIZ2, proPlan]);
    const id = s.rows[0].id;
    await expectZeroAffected(
      act(db, asUser(U.owner1), `update public.business_subscriptions set status = 'active' where id = $1`, [id]),
    );
    const adm = await act(db, asUser(U.admin), `update public.business_subscriptions set status = 'active', started_at = now() where id = $1`, [id]);
    expect(adm.affectedRows).toBe(1);
  });

  it('only an admin can delete a subscription', async () => {
    const s = await act(db, asService,
      `insert into public.business_subscriptions (business_id, plan_id, status) values ($1,$2,'requested') returning id`, [BIZ1, proPlan]);
    const id = s.rows[0].id;
    await expectZeroAffected(
      act(db, asUser(U.owner1), `delete from public.business_subscriptions where id = $1`, [id]),
    );
    const adm = await act(db, asUser(U.admin), `delete from public.business_subscriptions where id = $1`, [id]);
    expect(adm.affectedRows).toBe(1);
  });

  it('one active subscription per business (partial unique index)', async () => {
    // BIZ1 already has an active one from the read-isolation block
    await expectRejected(
      act(db, asService,
        `insert into public.business_subscriptions (business_id, plan_id, status) values ($1,$2,'active')`, [BIZ1, freePlan]),
      /duplicate key value|unique|business_subscriptions_one_active/i,
    );
  });
});
