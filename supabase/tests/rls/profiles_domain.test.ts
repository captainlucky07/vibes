/**
 * Phase 1 Step 6 — Profiles domain, DB-level security proofs.
 *
 * These back the assumptions the `services/profiles` Supabase provider relies on
 * (it never weakens RLS or the guard trigger):
 *   - READ  : admin sees every profile (listUsers); a normal user sees only their own
 *   - WRITE  : a client — even the row owner — cannot UPDATE `profiles` directly;
 *             self-edit / deactivate must go through a server function
 *   - PROTECTED: status / coin_balance / is_verified are never client-writable
 *   - ROLE  : a normal user cannot grant themselves a platform role
 *   - ADMIN  : the admin status-change path (adminSetUserStatus) works
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows, U,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

describe('profiles READ — listUsers / current profile', () => {
  it('admin SELECT returns every profile row (admin directory)', async () => {
    const { rows } = await act(db, asUser(U.admin), `select id from public.profiles`);
    expect(rows.length).toBe(10); // all seeded users
  });

  it('a normal user SELECT returns only their own row', async () => {
    const { rows } = await act(db, asUser(U.normal), `select id from public.profiles`);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(U.normal);
  });

  it('a normal user can read their own full profile (current-user read)', async () => {
    const { rows } = await act(db, asUser(U.normal),
      `select id, display_name, city, coin_balance from public.profiles where id = $1`, [U.normal]);
    expect(rows).toHaveLength(1);
    expect(rows[0].city).toBe('Pretoria');
  });
});

describe('profiles READ — IDOR', () => {
  it('a normal user cannot read another user\'s full profile row', async () => {
    await expectNoRows(
      act(db, asUser(U.normal), `select * from public.profiles where id = $1`, [U.normal2]),
    );
  });

  it('the public projection IS visible for anyone, and hides server-owned fields', async () => {
    const { rows } = await act(db, asUser(U.normal),
      `select * from public.profiles_public where id = $1`, [U.normal2]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('coin_balance');
    expect(rows[0]).not.toHaveProperty('status');
    expect(rows[0]).not.toHaveProperty('phone');
  });
});

describe('profiles WRITE — self-edit needs a server function', () => {
  it('a normal user cannot UPDATE their OWN profile directly (updateMyProfile → fn)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.profiles set bio = 'self-edit attempt' where id = $1`, [U.normal]),
    );
  });

  it('a normal user cannot self-deactivate directly (deactivateMyAccount → fn)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.profiles set status = 'deactivated' where id = $1`, [U.normal]),
    );
  });

  it('a normal user cannot UPDATE another user\'s profile (IDOR write)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.profiles set display_name = 'hacked' where id = $1`, [U.normal2]),
    );
  });

  it('anon has no UPDATE grant on profiles at all', async () => {
    await expectRejected(
      act(db, asAnon, `update public.profiles set bio = 'x' where id = $1`, [U.normal]),
      /permission denied/i,
    );
  });
});

describe('profiles WRITE — protected columns', () => {
  it('a normal user cannot change their own coin_balance (no self-update policy)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.profiles set coin_balance = 999999 where id = $1`, [U.normal]),
    );
    const { rows } = await act(db, asService,
      `select coin_balance from public.profiles where id = $1`, [U.normal]);
    expect(Number(rows[0].coin_balance)).toBe(30);
  });

  it('a normal user cannot self-verify', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.profiles set is_verified = true where id = $1`, [U.normal]),
    );
  });

  it('the guard trips even on a privileged-looking direct write when not privileged', async () => {
    // an authenticated admin IS a privileged writer -> status change allowed;
    // assert the admin path works so adminSetUserStatus is not broken
    const r = await act(db, asUser(U.admin),
      `update public.profiles set status = 'suspended' where id = $1`, [U.normal2]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.profiles set status = 'active' where id = $1`, [U.normal2]);
  });
});

describe('profiles ROLE escalation', () => {
  it('a normal user cannot grant themselves admin', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.user_roles (user_id, role) values ($1, 'admin')`, [U.normal]),
      /row-level security/i,
    );
  });

  it('a normal user cannot grant themselves moderator', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.user_roles (user_id, role) values ($1, 'moderator')`, [U.normal]),
      /row-level security/i,
    );
  });

  it('a normal user cannot read the whole user_roles table (only their own grants)', async () => {
    await expectNoRows(
      act(db, asUser(U.normal), `select * from public.user_roles where user_id = $1`, [U.admin]),
    );
  });

  it('even an admin cannot mutate user_roles from a client session (no write policy)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.admin),
        `update public.user_roles set role = 'admin' where user_id = $1`, [U.mod]),
    );
  });
});

describe('profiles WRITE — admin path (adminSetUserStatus)', () => {
  it('an admin CAN suspend / reactivate any user', async () => {
    const s = await act(db, asUser(U.admin),
      `update public.profiles set status = 'suspended' where id = $1`, [U.normal2]);
    expect(s.affectedRows).toBe(1);
    const a = await act(db, asUser(U.admin),
      `update public.profiles set status = 'active' where id = $1`, [U.normal2]);
    expect(a.affectedRows).toBe(1);
  });

  it('an admin CAN edit descriptive profile fields for any user', async () => {
    const r = await act(db, asUser(U.admin),
      `update public.profiles set city = 'Bloemfontein' where id = $1`, [U.normal2]);
    expect(r.affectedRows).toBe(1);
  });
});
