/**
 * Phase 1 Step 12 — Rewards domain, DB-level security proofs.
 *
 * `public.reward_ledger` (0010): `reward_ledger_select` is
 * `user_id = auth.uid() OR is_admin()`; **NO INSERT / UPDATE / DELETE policy**
 * (service-role only) PLUS `guard_ledger_immutable` (0015) which rejects
 * UPDATE / DELETE for EVERYONE — including the service role. `profiles.coin_balance`
 * is server-controlled (guard_profiles).
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows,
  U,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

const seedLedger = (user: string, delta = 10, reason = 'check_in', bal = 40) =>
  act(db, asService,
    `insert into public.reward_ledger (user_id, delta, reason, balance_after) values ($1,$2,$3,$4) returning id`,
    [user, delta, reason, bal]);

describe('reward_ledger — read-own, no client write', () => {
  it('a user reads only their own ledger; a stranger / anon cannot read it', async () => {
    const r = await seedLedger(U.normal2, 15, 'promo', 45);
    const id = r.rows[0].id;
    const own = await act(db, asUser(U.normal2), `select id from public.reward_ledger where id = $1`, [id]);
    expect(own.rows).toHaveLength(1);
    await expectNoRows(act(db, asUser(U.normal), `select id from public.reward_ledger where id = $1`, [id]));
    await expectNoRows(act(db, asAnon, `select id from public.reward_ledger where id = $1`, [id]));
    // an admin can read anyone's
    const adm = await act(db, asUser(U.admin), `select id from public.reward_ledger where id = $1`, [id]);
    expect(adm.rows).toHaveLength(1);
  });

  it('a normal user cannot INSERT a ledger row (award themselves)', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.reward_ledger (user_id, delta, reason, balance_after) values ($1, 100000, 'promo', 100000)`, [U.normal]),
      /row-level security/i,
    );
  });
  it('a normal user cannot award ANOTHER user coins', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.reward_ledger (user_id, delta, reason, balance_after) values ($1, 100000, 'promo', 100000)`, [U.normal2]),
      /row-level security/i,
    );
  });
  it('an authenticated admin ALSO cannot INSERT a ledger row (service-role only)', async () => {
    await expectRejected(
      act(db, asUser(U.admin),
        `insert into public.reward_ledger (user_id, delta, reason, balance_after) values ($1, 5, 'adjustment', 45)`, [U.normal]),
      /row-level security/i,
    );
  });
  it('the service role CAN INSERT (the awardCheckInCoins path)', async () => {
    const r = await act(db, asService,
      `insert into public.reward_ledger (user_id, delta, reason, balance_after) values ($1, 10, 'check_in', 40) returning id`, [U.normal]);
    expect(r.rows).toHaveLength(1);
  });
});

describe('reward_ledger — append-only (immutable history)', () => {
  it('the service role cannot UPDATE or DELETE a ledger row', async () => {
    await act(db, asService, `insert into public.reward_ledger (user_id, delta, reason, balance_after) values ($1, 10, 'check_in', 10)`, [U.normal2]);
    await expectRejected(
      act(db, asService, `update public.reward_ledger set delta = 999 where user_id = $1`, [U.normal2]),
      /append-only/i,
    );
    await expectRejected(
      act(db, asService, `delete from public.reward_ledger where user_id = $1`, [U.normal2]),
      /append-only/i,
    );
  });
  it('an admin cannot mutate the ledger (no UPDATE policy → 0 rows)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.admin), `update public.reward_ledger set delta = 1 where user_id = $1`, [U.normal]),
    );
  });
  it('the balance_after >= 0 check is enforced', async () => {
    await expectRejected(
      act(db, asService, `insert into public.reward_ledger (user_id, delta, reason, balance_after) values ($1, -5, 'adjustment', -5)`, [U.normal]),
      /reward_ledger_balance_nonneg|check constraint/i,
    );
  });
});

describe('coin_balance — server-controlled mirror', () => {
  it('a user cannot directly increase their own coin_balance (guard_profiles / no self-update policy)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.profiles set coin_balance = 999999 where id = $1`, [U.normal]),
    );
  });
  it('a user cannot increase ANOTHER user\'s coin_balance', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.profiles set coin_balance = 999999 where id = $1`, [U.normal2]),
    );
  });
  it('an admin editing a profile still cannot move coin_balance (guard_profiles) unless privileged', async () => {
    // guard_profiles lets a privileged writer (service role / is_admin) through
    const r = await act(db, asUser(U.admin), `update public.profiles set coin_balance = 50 where id = $1`, [U.normal]);
    expect(r.affectedRows).toBe(1); // admin IS a privileged writer per is_privileged_writer()
    await act(db, asService, `update public.profiles set coin_balance = 30 where id = $1`, [U.normal]);
  });
});
