/**
 * Phase 1 Step 14B — Businesses / business_members / business_applications,
 * DB-level RLS proofs (migrations 0017 + guard 0015, unchanged).
 *
 *   businesses            : no client INSERT; owner/admin UPDATE; verification_status guarded
 *   business_members      : business_owner (or admin) manages membership
 *   business_applications : owner sees/edits own while draft|more_info; admin reviews
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows,
  U, BIZ1, BIZ2,
} from './helpers';

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
  // the seed's BIZ1 application is 'submitted' (an owner can't edit it, and
  // business_applications_open_uniq is one-open-per-business) — replace it with a
  // DRAFT so the owner-edit path is exercisable.
  await act(db, asService, `delete from public.business_applications where business_id = $1`, [BIZ1]);
  await act(db, asService,
    `insert into public.business_applications (id, business_id, status) values ($1, $2, 'draft')`,
    ['bbbbbbbb-0000-0000-0000-00000000a002', BIZ1]);
}, 60_000);
afterAll(async () => { await db?.close?.(); });

const DRAFT_APP = 'bbbbbbbb-0000-0000-0000-00000000a002';

describe('businesses — no client INSERT; owner/admin UPDATE; guard on verification_status', () => {
  it('anon and a normal user cannot INSERT a business (no policy at all)', async () => {
    await expectRejected(
      act(db, asAnon, `insert into public.businesses (legal_name, business_type) values ('X','club')`),
      /row-level security|permission denied/i,
    );
    await expectRejected(
      act(db, asUser(U.normal), `insert into public.businesses (legal_name, business_type) values ('X','club')`),
      /row-level security/i,
    );
  });

  it('a business_owner can update descriptive fields of their business; a non-member cannot', async () => {
    const own = await act(db, asUser(U.owner1),
      `update public.businesses set description = 'rooftop' where id = $1`, [BIZ1]);
    expect(own.affectedRows).toBe(1);
    await expectZeroAffected(
      act(db, asUser(U.owner2), `update public.businesses set description = 'pwn' where id = $1`, [BIZ1]),
    );
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.businesses set description = 'pwn' where id = $1`, [BIZ1]),
    );
  });

  it('a business_staff member cannot update the business (owner/admin only)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.staff1), `update public.businesses set description = 'staff' where id = $1`, [BIZ1]),
    );
  });

  it('an owner cannot change businesses.verification_status (guard_businesses); an admin can', async () => {
    // BIZ2 verification_status = 'none' in the seed; owner2 owns it.
    await expectRejected(
      act(db, asUser(U.owner2), `update public.businesses set verification_status = 'verified' where id = $1`, [BIZ2]),
      /server-controlled/i,
    );
    const still = await act(db, asService, `select verification_status from public.businesses where id = $1`, [BIZ2]);
    expect(still.rows[0].verification_status).toBe('none');

    const adm = await act(db, asUser(U.admin),
      `update public.businesses set verification_status = 'verified' where id = $1`, [BIZ2]);
    expect(adm.affectedRows).toBe(1);
    await act(db, asService, `update public.businesses set verification_status = 'none' where id = $1`, [BIZ2]);
  });

  it('a business is publicly readable only when verified; a member always sees their own', async () => {
    // BIZ2 verification_status = 'none' in the seed
    await expectNoRows(act(db, asUser(U.normal), `select id from public.businesses where id = $1`, [BIZ2]));
    const owner = await act(db, asUser(U.owner2), `select id from public.businesses where id = $1`, [BIZ2]);
    expect(owner.rows).toHaveLength(1);
  });
});

describe('business_members — business_owner manages membership', () => {
  it('a normal user cannot add themselves to a business', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.business_members (business_id, user_id, role) values ($1, $2, 'business_staff')`,
        [BIZ1, U.normal]),
      /row-level security/i,
    );
  });

  it('a business_owner can add a member; a business_staff member cannot', async () => {
    const ok = await act(db, asUser(U.owner1),
      `insert into public.business_members (business_id, user_id, role) values ($1, $2, 'business_staff') returning id`,
      [BIZ1, U.normal2]);
    expect(ok.rows).toHaveLength(1);
    await act(db, asService, `delete from public.business_members where business_id = $1 and user_id = $2`, [BIZ1, U.normal2]);

    await expectRejected(
      act(db, asUser(U.staff1),
        `insert into public.business_members (business_id, user_id, role) values ($1, $2, 'business_staff')`,
        [BIZ1, U.normal]),
      /row-level security/i,
    );
  });

  it('a non-owner cannot delete another business\'s members', async () => {
    await expectZeroAffected(
      act(db, asUser(U.owner2), `delete from public.business_members where business_id = $1 and user_id = $2`, [BIZ1, U.staff1]),
    );
  });
});

describe('business_applications — owner edits own draft; admin reviews', () => {
  it('an owner sees their business\'s application; a stranger and anon do not', async () => {
    const owner = await act(db, asUser(U.owner1), `select id from public.business_applications where id = $1`, [DRAFT_APP]);
    expect(owner.rows).toHaveLength(1);
    await expectNoRows(act(db, asUser(U.normal), `select id from public.business_applications where id = $1`, [DRAFT_APP]));
    await expectNoRows(act(db, asAnon, `select id from public.business_applications where id = $1`, [DRAFT_APP]));
    const adm = await act(db, asUser(U.admin), `select id from public.business_applications where id = $1`, [DRAFT_APP]);
    expect(adm.rows).toHaveLength(1);
  });

  it('an owner can edit their DRAFT application; cannot self-approve', async () => {
    const edit = await act(db, asUser(U.owner1),
      `update public.business_applications set status = 'submitted' where id = $1`, [DRAFT_APP]);
    expect(edit.affectedRows).toBe(1);
    // now 'submitted' — owner can no longer edit it (USING is draft|more_info)
    await expectZeroAffected(
      act(db, asUser(U.owner1), `update public.business_applications set status = 'draft' where id = $1`, [DRAFT_APP]),
    );
    // an owner can NEVER move it to approved/rejected (check clause)
    await act(db, asService, `update public.business_applications set status = 'draft' where id = $1`, [DRAFT_APP]);
    await expectRejected(
      act(db, asUser(U.owner1), `update public.business_applications set status = 'approved' where id = $1`, [DRAFT_APP]),
      /row-level security|new row violates/i,
    );
  });

  it('a normal user cannot touch another business\'s application', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.business_applications set status = 'approved' where id = $1`, [DRAFT_APP]),
    );
  });

  it('an admin can review any application (approve / feedback)', async () => {
    const r = await act(db, asUser(U.admin),
      `update public.business_applications set status = 'approved', admin_feedback = 'ok', reviewer_id = $2 where id = $1`,
      [DRAFT_APP, U.admin]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.business_applications set status = 'draft', reviewer_id = null where id = $1`, [DRAFT_APP]);
  });

  it('anon cannot create an application', async () => {
    await expectRejected(
      act(db, asAnon, `insert into public.business_applications (business_id, status) values ($1, 'draft')`, [BIZ1]),
      /row-level security|permission denied/i,
    );
  });
});
