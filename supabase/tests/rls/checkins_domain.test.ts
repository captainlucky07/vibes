/**
 * Phase 1 Step 12 — Check-ins domain, DB-level security proofs.
 *
 * `public.check_ins` (0010): `check_ins_select using (true)`; `check_ins_delete`
 * own/admin; **NO INSERT / UPDATE policy** — only the service role (the
 * `awardCheckInCoins` Edge Function) writes. `check_ins_one_reward_per_day` is a
 * partial unique index on (user_id, venue_id, checkin_local_day) WHERE
 * coins_awarded > 0. `checkin_local_day` is filled by a BEFORE-INSERT trigger.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected,
  U, VENUE1, VENUE2,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

describe('check_ins — server-written only', () => {
  it('anon cannot insert a check-in', async () => {
    await expectRejected(
      act(db, asAnon, `insert into public.check_ins (user_id, venue_id) values ($1,$2)`, [U.normal, VENUE1]),
      /permission denied/i,
    );
  });
  it('an authenticated user cannot insert a check-in (no INSERT policy)', async () => {
    await expectRejected(
      act(db, asUser(U.normal), `insert into public.check_ins (user_id, venue_id) values ($1,$2)`, [U.normal, VENUE1]),
      /row-level security/i,
    );
  });
  it('an authenticated user cannot insert a check-in AS another user either', async () => {
    await expectRejected(
      act(db, asUser(U.normal), `insert into public.check_ins (user_id, venue_id, coins_awarded) values ($1,$2,10)`, [U.normal2, VENUE1]),
      /row-level security/i,
    );
  });
  it('the service role (Edge Function path) CAN insert; the trigger fills checkin_local_day', async () => {
    const r = await act(db, asService,
      `insert into public.check_ins (user_id, venue_id, coins_awarded) values ($1,$2,10) returning id, checkin_local_day`, [U.normal, VENUE1]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].checkin_local_day).toBeTruthy();
    await act(db, asService, `delete from public.check_ins where user_id = $1`, [U.normal]);
  });
});

describe('check_ins — one reward per user/venue/day', () => {
  it('a second reward-bearing check-in for the same user+venue+day is rejected', async () => {
    await act(db, asService, `insert into public.check_ins (user_id, venue_id, coins_awarded) values ($1,$2,10)`, [U.normal, VENUE1]);
    await expectRejected(
      act(db, asService, `insert into public.check_ins (user_id, venue_id, coins_awarded) values ($1,$2,10)`, [U.normal, VENUE1]),
      /duplicate key value|unique|check_ins_one_reward_per_day/i,
    );
    // a NON-rewarding check-in for the same key IS allowed (partial index: coins_awarded > 0)
    const ok = await act(db, asService, `insert into public.check_ins (user_id, venue_id, coins_awarded) values ($1,$2,0) returning id`, [U.normal, VENUE1]);
    expect(ok.rows).toHaveLength(1);
    // a reward-bearing check-in at a DIFFERENT venue is allowed
    const ok2 = await act(db, asService, `insert into public.check_ins (user_id, venue_id, coins_awarded) values ($1,$2,10) returning id`, [U.normal, VENUE2]);
    expect(ok2.rows).toHaveLength(1);
    await act(db, asService, `delete from public.check_ins where user_id = $1`, [U.normal]);
  });
});

describe('check_ins — ownership on delete / update (IDOR)', () => {
  it('a user can delete their own check-in; a stranger cannot; an admin can', async () => {
    const a = await act(db, asService, `insert into public.check_ins (user_id, venue_id) values ($1,$2) returning id`, [U.normal, VENUE1]);
    const b = await act(db, asService, `insert into public.check_ins (user_id, venue_id) values ($1,$2) returning id`, [U.normal2, VENUE1]);
    await expectZeroAffected(
      act(db, asUser(U.normal2), `delete from public.check_ins where id = $1`, [a.rows[0].id]),
    );
    const own = await act(db, asUser(U.normal), `delete from public.check_ins where id = $1`, [a.rows[0].id]);
    expect(own.affectedRows).toBe(1);
    const adm = await act(db, asUser(U.admin), `delete from public.check_ins where id = $1`, [b.rows[0].id]);
    expect(adm.affectedRows).toBe(1);
  });
  it('no UPDATE path for any client (0 rows) — even the owner', async () => {
    const r = await act(db, asService, `insert into public.check_ins (user_id, venue_id, coins_awarded) values ($1,$2,0) returning id`, [U.normal, VENUE1]);
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.check_ins set coins_awarded = 999 where id = $1`, [r.rows[0].id]),
    );
    await expectZeroAffected(
      act(db, asUser(U.admin), `update public.check_ins set coins_awarded = 999 where id = $1`, [r.rows[0].id]),
    );
    await act(db, asService, `delete from public.check_ins where id = $1`, [r.rows[0].id]);
  });
  it('check_ins are publicly readable (feeds "N checked in")', async () => {
    const { rows } = await act(db, asAnon, `select count(*)::int n from public.check_ins`);
    expect(rows[0].n).toBeGreaterThanOrEqual(0);
  });
});
