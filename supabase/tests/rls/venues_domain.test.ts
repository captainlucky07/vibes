/**
 * Phase 1 Step 7 — Venues domain, DB-level security proofs.
 *
 * These back the assumptions the `services/venues` Supabase provider relies on
 * (it never weakens RLS or the guard trigger):
 *   - READ    : `venues_select using (true)` — anyone, incl. anon
 *   - UPDATE   : `owns_venue(id) or is_admin()` (0017) + `guard_venues` (0015)
 *              blocks verified / verification_type / featured / subscription_tier
 *              / business_id
 *   - INSERT   : business member only; `public.businesses` has NO client INSERT
 *   - DELETE   : admin only
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, U, BIZ1, BIZ2, VENUE1, VENUE2,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

const uuid = () => '22222222-2222-4222-8222-' + Math.floor(Math.random() * 1e12).toString().padStart(12, '0');

describe('venues READ — public', () => {
  it('anon can list venues', async () => {
    const { rows } = await act(db, asAnon, `select id, name from public.venues`);
    expect(rows.length).toBe(2);
  });
  it('a normal user can read any single venue', async () => {
    const { rows } = await act(db, asUser(U.normal), `select * from public.venues where id = $1`, [VENUE2]);
    expect(rows).toHaveLength(1);
  });
});

describe('venues UPDATE — owner / admin only', () => {
  it('the business owner CAN update descriptive fields of their venue', async () => {
    const r = await act(db, asUser(U.owner1),
      `update public.venues set description = 'new copy', phone = '011 555' where id = $1`, [VENUE1]);
    expect(r.affectedRows).toBe(1);
  });

  it('business STAFF (not owner) can still update via owns_venue (any member)', async () => {
    // owns_venue() is membership-any-role; the provider surface is owner-driven,
    // but assert the policy as written so a future tightening is caught.
    const r = await act(db, asUser(U.staff1),
      `update public.venues set description = 'staff edit' where id = $1`, [VENUE1]);
    expect(r.affectedRows).toBe(1);
  });

  it('a DIFFERENT business owner cannot touch this venue (IDOR → 0 rows)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.owner2), `update public.venues set name = 'stolen' where id = $1`, [VENUE1]),
    );
  });

  it('a normal user cannot update any venue (0 rows)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.venues set name = 'x' where id = $1`, [VENUE1]),
    );
  });

  it('anon has no UPDATE grant at all', async () => {
    await expectRejected(
      act(db, asAnon, `update public.venues set name = 'x' where id = $1`, [VENUE1]),
      /permission denied/i,
    );
  });
});

describe('venues UPDATE — protected columns (guard_venues)', () => {
  for (const col of ['verified', 'featured'] as const) {
    it(`owner cannot self-set ${col}`, async () => {
      await expectRejected(
        act(db, asUser(U.owner1), `update public.venues set ${col} = true where id = $1`, [VENUE1]),
        new RegExp(`venues.${col} is server-controlled`, 'i'),
      );
    });
  }
  it('owner cannot set verification_type', async () => {
    await expectRejected(
      act(db, asUser(U.owner1), `update public.venues set verification_type = 'official' where id = $1`, [VENUE1]),
      /verification_type is server-controlled/i,
    );
  });
  it('owner cannot set subscription_tier', async () => {
    await expectRejected(
      act(db, asUser(U.owner1), `update public.venues set subscription_tier = 'premium' where id = $1`, [VENUE1]),
      /subscription_tier is server-controlled/i,
    );
  });
  it('owner cannot reassign business_id', async () => {
    await expectRejected(
      act(db, asUser(U.owner1), `update public.venues set business_id = $1 where id = $2`, [BIZ2, VENUE1]),
      /business_id cannot be reassigned/i,
    );
  });

  it('an ADMIN can set verified / featured (privileged writer)', async () => {
    const r = await act(db, asUser(U.admin),
      `update public.venues set verified = true, featured = true where id = $1`, [VENUE1]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.venues set verified = false, featured = false where id = $1`, [VENUE1]);
  });

  it('the service role (Edge Function path) can set verified', async () => {
    const r = await act(db, asService, `update public.venues set verified = true where id = $1`, [VENUE2]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.venues set verified = false where id = $1`, [VENUE2]);
  });
});

describe('venues INSERT — member only; businesses has no client INSERT', () => {
  it('a normal user cannot insert a venue (not a business member)', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.venues (business_id, name, city) values ($1, 'x', 'JHB')`, [BIZ1]),
      /row-level security/i,
    );
  });

  it('a business owner CAN insert a venue for their own business', async () => {
    const id = uuid();
    const r = await act(db, asUser(U.owner1),
      `insert into public.venues (id, business_id, name, city) values ($1, $2, 'New Room', 'Pretoria') returning id`,
      [id, BIZ1]);
    expect(r.rows).toHaveLength(1);
    await act(db, asService, `delete from public.venues where id = $1`, [id]);
  });

  it('a business owner canNOT insert a venue into another business', async () => {
    await expectRejected(
      act(db, asUser(U.owner1),
        `insert into public.venues (business_id, name, city) values ($1, 'x', 'JHB')`, [BIZ2]),
      /row-level security/i,
    );
  });

  it('NO client role can insert a business (service / onboarding fn only)', async () => {
    for (const who of [asAnon, asUser(U.normal), asUser(U.owner1), asUser(U.admin)]) {
      await expectRejected(
        act(db, who, `insert into public.businesses (legal_name, business_type) values ('Hacked LLC', 'club')`),
        /row-level security|permission denied/i,
      );
    }
  });

  it('the service role CAN bootstrap a business + owner membership (createVenue fn path)', async () => {
    const bizId = uuid();
    const r1 = await act(db, asService,
      `insert into public.businesses (id, legal_name, business_type) values ($1, 'Fn Biz', 'bar') returning id`, [bizId]);
    expect(r1.rows).toHaveLength(1);
    const r2 = await act(db, asService,
      `insert into public.business_members (business_id, user_id, role) values ($1, $2, 'business_owner') returning id`,
      [bizId, U.normal2]);
    expect(r2.rows).toHaveLength(1);
    // and now that user owns_venue for a venue in that business
    const vId = uuid();
    await act(db, asService, `insert into public.venues (id, business_id, name, city) values ($1,$2,'Fn Venue','JHB')`, [vId, bizId]);
    const ok = await act(db, asUser(U.normal2), `update public.venues set description = 'mine now' where id = $1`, [vId]);
    expect(ok.affectedRows).toBe(1);
    await act(db, asService, `delete from public.venues where id = $1`, [vId]);
    await act(db, asService, `delete from public.businesses where id = $1`, [bizId]);
  });
});

describe('venues DELETE — admin only', () => {
  it('an owner cannot delete their own venue', async () => {
    await expectZeroAffected(
      act(db, asUser(U.owner1), `delete from public.venues where id = $1`, [VENUE1]),
    );
  });
  it('a normal user cannot delete any venue', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal), `delete from public.venues where id = $1`, [VENUE2]),
    );
  });
  it('an admin CAN delete a venue', async () => {
    const id = uuid();
    await act(db, asService, `insert into public.venues (id, business_id, name, city) values ($1,$2,'Temp','JHB')`, [id, BIZ1]);
    const r = await act(db, asUser(U.admin), `delete from public.venues where id = $1`, [id]);
    expect(r.affectedRows).toBe(1);
  });
});

// ownership self-grant (business_members INSERT/UPDATE with no client write path)
// is covered in rls.test.ts §5/§15-17; the venue-facing consequence is asserted
// above ("a normal user cannot insert a venue").
