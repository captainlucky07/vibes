/**
 * Phase 1 Step 10 — Follows domain, DB-level security proofs.
 *
 * Backs the `services/follows` Supabase provider:
 *   - READ    : `follows_select using(true)` — public.
 *   - INSERT   : `with check (follower_id = auth.uid())` — a client cannot
 *              follow AS someone else.
 *   - DELETE   : `follower_id = auth.uid() OR is_admin()`.
 *   - NO update policy — a follow row is immutable.
 *   - `follows_target_chk` + `unique(follower_id, target_type, target_id)`.
 *   - `target_id` is `generated always as (coalesce(...)) stored`.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected,
  U, VENUE1, VENUE2, ARTIST1, EVENT_PUB,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

async function follow(who: string, type: string, col: string, target: string) {
  return act(db, asUser(who),
    `insert into public.follows (follower_id, target_type, ${col}) values ($1,$2,$3) returning id, target_id`,
    [who, type, target]);
}

describe('follows — self-only writes', () => {
  it('anon can read follows', async () => {
    const { rows } = await act(db, asAnon, `select count(*)::int n from public.follows`);
    expect(rows[0].n).toBeGreaterThanOrEqual(0);
  });

  it('a user CAN follow a venue / artist / event as themselves; target_id is the generated coalesce', async () => {
    const v = await follow(U.normal, 'venue', 'venue_id', VENUE1);
    expect(v.rows[0].target_id).toBe(VENUE1);
    const a = await follow(U.normal, 'artist', 'artist_id', ARTIST1);
    expect(a.rows[0].target_id).toBe(ARTIST1);
    const e = await follow(U.normal, 'event', 'event_id', EVENT_PUB);
    expect(e.rows[0].target_id).toBe(EVENT_PUB);
    await act(db, asService, `delete from public.follows where follower_id = $1`, [U.normal]);
  });

  it('a user CAN follow another user (target_type=user)', async () => {
    const r = await act(db, asUser(U.normal),
      `insert into public.follows (follower_id, target_type, target_user_id) values ($1,'user',$2) returning target_id`,
      [U.normal, U.normal2]);
    expect(r.rows[0].target_id).toBe(U.normal2);
    await act(db, asService, `delete from public.follows where follower_id = $1`, [U.normal]);
  });

  it('a user CANNOT follow AS someone else (with-check)', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.follows (follower_id, target_type, venue_id) values ($1,'venue',$2)`, [U.normal2, VENUE1]),
      /row-level security/i,
    );
  });

  it('anon has no INSERT grant', async () => {
    await expectRejected(
      act(db, asAnon, `insert into public.follows (follower_id, target_type, venue_id) values ($1,'venue',$2)`, [U.normal, VENUE1]),
      /permission denied/i,
    );
  });
});

describe('follows — delete scoping (IDOR)', () => {
  it('a user can delete their own follow; a stranger deletes 0 rows; an admin can delete any', async () => {
    await follow(U.normal, 'venue', 'venue_id', VENUE1);
    await expectZeroAffected(
      act(db, asUser(U.normal2), `delete from public.follows where follower_id = $1 and target_type='venue' and target_id=$2`, [U.normal, VENUE1]),
    );
    const mine = await act(db, asUser(U.normal), `delete from public.follows where follower_id = $1 and target_type='venue' and target_id=$2`, [U.normal, VENUE1]);
    expect(mine.affectedRows).toBe(1);

    await follow(U.normal, 'venue', 'venue_id', VENUE2);
    const adm = await act(db, asUser(U.admin), `delete from public.follows where follower_id = $1`, [U.normal]);
    expect(adm.affectedRows).toBe(1);
  });
});

describe('follows — immutable + constrained', () => {
  it('there is no UPDATE path (0 rows)', async () => {
    await follow(U.normal, 'venue', 'venue_id', VENUE1);
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.follows set target_type = 'artist' where follower_id = $1`, [U.normal]),
    );
    await act(db, asService, `delete from public.follows where follower_id = $1`, [U.normal]);
  });

  it('a duplicate follow is rejected by the unique index', async () => {
    await follow(U.normal, 'venue', 'venue_id', VENUE1);
    await expectRejected(
      act(db, asUser(U.normal), `insert into public.follows (follower_id, target_type, venue_id) values ($1,'venue',$2)`, [U.normal, VENUE1]),
      /duplicate key value|unique/i,
    );
    await act(db, asService, `delete from public.follows where follower_id = $1`, [U.normal]);
  });

  it('two typed columns at once is rejected by the CHECK', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.follows (follower_id, target_type, venue_id, artist_id) values ($1,'venue',$2,$3)`,
        [U.normal, VENUE1, ARTIST1]),
      /follows_target_chk|check constraint/i,
    );
  });
});
