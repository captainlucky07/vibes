/**
 * Phase 1 Step 18 — Promotions, DB-level RLS proofs (migration 0017, unchanged).
 *
 *   promotion_products : public SELECT; ALL write = is_admin()
 *   campaigns          : SELECT = admin | business member (NOT public — budget /
 *                        admin_feedback never leak); INSERT = any member;
 *                        UPDATE USING = admin | member, CHECK restricts a member
 *                        to status in (draft,rejected,pending_payment) — a member
 *                        cannot self-promote to `active`; DELETE = admin | member
 *                        while status='draft'. `campaigns_date_chk`: end >= start.
 *                        No guard trigger.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected,
  U, BIZ1, BIZ2, VENUE1,
} from './helpers';

let db: PGlite;
let product: string;
beforeAll(async () => {
  db = await freshDb();
  const p = await act(db, asService, `select id from public.promotion_products where code = 'boost_event'`);
  product = p.rows[0].id;
}, 60_000);
afterAll(async () => { await db?.close?.(); });

describe('promotion_products — public read, admin write', () => {
  it('anyone (even anon) can read the catalog', async () => {
    const anon = await act(db, asAnon, `select count(*)::int n from public.promotion_products`);
    expect(anon.rows[0].n).toBeGreaterThanOrEqual(1);
    const user = await act(db, asUser(U.normal), `select code from public.promotion_products`);
    expect(user.rows.map((r: { code: string }) => r.code)).toContain('boost_event');
  });

  it('a non-admin cannot insert / update / delete a product; an admin can', async () => {
    await expectRejected(
      act(db, asUser(U.owner1), `insert into public.promotion_products (code, name) values ('featured_venue','X')`),
      /row-level security/i,
    );
    await expectZeroAffected(
      act(db, asUser(U.owner1), `update public.promotion_products set price_zar = 1 where id = $1`, [product]),
    );
    await expectZeroAffected(
      act(db, asUser(U.owner1), `delete from public.promotion_products where id = $1`, [product]),
    );
    const adm = await act(db, asUser(U.admin), `update public.promotion_products set price_zar = 175 where id = $1`, [product]);
    expect(adm.affectedRows).toBe(1);
  });
});

describe('campaigns — ownership on create', () => {
  it('a business member (owner or staff) can create a campaign for their business', async () => {
    const a = await act(db, asUser(U.owner1),
      `insert into public.campaigns (business_id, campaign_type, status) values ($1,'boost_event','pending_payment') returning id`, [BIZ1]);
    expect(a.rows).toHaveLength(1);
    const b = await act(db, asUser(U.staff1),
      `insert into public.campaigns (business_id, campaign_type, status) values ($1,'featured_venue','draft') returning id`, [BIZ1]);
    expect(b.rows).toHaveLength(1);
  });

  it('a non-member cannot create a campaign for a business', async () => {
    await expectRejected(
      act(db, asUser(U.normal), `insert into public.campaigns (business_id, campaign_type) values ($1,'boost_event')`, [BIZ1]),
      /row-level security/i,
    );
  });

  it('an owner cannot create a campaign for a DIFFERENT business (cross-business)', async () => {
    await expectRejected(
      act(db, asUser(U.owner1), `insert into public.campaigns (business_id, campaign_type) values ($1,'boost_event')`, [BIZ2]),
      /row-level security/i,
    );
  });

  it('anon cannot create a campaign (table grant)', async () => {
    await expectRejected(
      act(db, asAnon, `insert into public.campaigns (business_id, campaign_type) values ($1,'boost_event')`, [BIZ1]),
      /permission denied|row-level security/i,
    );
  });

  it('the end >= start date check is enforced', async () => {
    await expectRejected(
      act(db, asUser(U.owner1),
        `insert into public.campaigns (business_id, campaign_type, start_date, end_date) values ($1,'boost_event','2026-06-10','2026-06-01')`, [BIZ1]),
      /campaigns_date_chk|check constraint/i,
    );
  });
});

describe('campaigns — read isolation (private: budget / admin_feedback never leak)', () => {
  beforeAll(async () => {
    await act(db, asService,
      `insert into public.campaigns (id, business_id, venue_id, campaign_type, budget_zar, admin_feedback, status) values
        ('11111111-0000-0000-0000-0000000000d1', $1, $3, 'boost_event', 999, 'internal note', 'active'),
        ('11111111-0000-0000-0000-0000000000d2', $2, null, 'featured_venue', 500, 'other note', 'pending_payment')`,
      [BIZ1, BIZ2, VENUE1]);
  });

  it('the owner + a member see their business campaign; a stranger and anon see nothing', async () => {
    const owner = await act(db, asUser(U.owner1), `select budget_zar, admin_feedback from public.campaigns where business_id = $1`, [BIZ1]);
    expect(owner.rows.some((r: { budget_zar: string }) => Number(r.budget_zar) === 999)).toBe(true);
    const staff = await act(db, asUser(U.staff1), `select id from public.campaigns where business_id = $1`, [BIZ1]);
    expect(staff.rows.length).toBeGreaterThanOrEqual(1);
    const stranger = await act(db, asUser(U.normal), `select id, budget_zar from public.campaigns`);
    expect(stranger.rows).toHaveLength(0);
    const anon = await act(db, asAnon, `select count(*)::int n from public.campaigns`);
    expect(anon.rows[0].n).toBe(0);
  });

  it('owner2 cannot see BIZ1’s campaigns; an admin sees all incl. admin_feedback', async () => {
    const o2 = await act(db, asUser(U.owner2), `select id from public.campaigns where business_id = $1`, [BIZ1]);
    expect(o2.rows).toHaveLength(0);
    const adm = await act(db, asUser(U.admin), `select admin_feedback from public.campaigns where id = '11111111-0000-0000-0000-0000000000d1'`);
    expect(adm.rows[0].admin_feedback).toBe('internal note');
  });
});

describe('campaigns — update / delete', () => {
  it('a member may edit a draft/rejected campaign but CANNOT self-promote to active', async () => {
    const s = await act(db, asService,
      `insert into public.campaigns (business_id, campaign_type, status) values ($1,'boost_event','draft') returning id`, [BIZ1]);
    const id = s.rows[0].id;
    const ok = await act(db, asUser(U.owner1), `update public.campaigns set target_audience = 'students' where id = $1`, [id]);
    expect(ok.affectedRows).toBe(1);
    await expectRejected(
      act(db, asUser(U.owner1), `update public.campaigns set status = 'active' where id = $1`, [id]),
      /row-level security|new row violates/i,
    );
  });

  it('a member cannot edit a campaign once it is active; an admin can transition it', async () => {
    const s = await act(db, asService,
      `insert into public.campaigns (business_id, campaign_type, status) values ($1,'boost_event','active') returning id`, [BIZ1]);
    const id = s.rows[0].id;
    await expectZeroAffected(
      act(db, asUser(U.owner1), `update public.campaigns set status = 'paused' where id = $1`, [id]),
    );
    const adm = await act(db, asUser(U.admin), `update public.campaigns set status = 'completed', admin_feedback = 'done' where id = $1`, [id]);
    expect(adm.affectedRows).toBe(1);
  });

  it('a member may delete only a draft campaign; an admin may delete any', async () => {
    const draft = await act(db, asService, `insert into public.campaigns (business_id, campaign_type, status) values ($1,'boost_event','draft') returning id`, [BIZ1]);
    const active = await act(db, asService, `insert into public.campaigns (business_id, campaign_type, status) values ($1,'boost_event','active') returning id`, [BIZ1]);
    const d = await act(db, asUser(U.owner1), `delete from public.campaigns where id = $1`, [draft.rows[0].id]);
    expect(d.affectedRows).toBe(1);
    await expectZeroAffected(
      act(db, asUser(U.owner1), `delete from public.campaigns where id = $1`, [active.rows[0].id]),
    );
    const adm = await act(db, asUser(U.admin), `delete from public.campaigns where id = $1`, [active.rows[0].id]);
    expect(adm.affectedRows).toBe(1);
  });
});
