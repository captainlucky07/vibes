/**
 * Phase 1 Step 11 — Likes domain, DB-level security proofs.
 *
 * Likes live in the `posts` domain seam. `public.likes` PK is
 * `(post_id, user_id)` — that IS the uniqueness. RLS (0017):
 *   - `likes_select` : `using (true)` — public.
 *   - `likes_insert` : `with check (user_id = auth.uid())`.
 *   - `likes_delete` : `user_id = auth.uid() OR is_admin()`.
 *   - no update policy.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected,
  U, POST1, POST2,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

describe('likes — self-only, unique per (post, user)', () => {
  it('anon can read likes', async () => {
    const { rows } = await act(db, asAnon, `select count(*)::int n from public.likes`);
    expect(rows[0].n).toBeGreaterThanOrEqual(0);
  });

  it('a user CAN like a post as themselves; CANNOT as someone else', async () => {
    const r = await act(db, asUser(U.normal),
      `insert into public.likes (post_id, user_id) values ($1,$2) returning post_id`, [POST2, U.normal]);
    expect(r.rows).toHaveLength(1);
    await act(db, asService, `delete from public.likes where user_id = $1`, [U.normal]);

    await expectRejected(
      act(db, asUser(U.normal), `insert into public.likes (post_id, user_id) values ($1,$2)`, [POST2, U.normal2]),
      /row-level security/i,
    );
  });

  it('a duplicate like (same post + user) is rejected by the composite PK', async () => {
    await act(db, asUser(U.normal), `insert into public.likes (post_id, user_id) values ($1,$2)`, [POST2, U.normal]);
    await expectRejected(
      act(db, asUser(U.normal), `insert into public.likes (post_id, user_id) values ($1,$2)`, [POST2, U.normal]),
      /duplicate key value|unique|primary key/i,
    );
    await act(db, asService, `delete from public.likes where user_id = $1`, [U.normal]);
  });

  it('unlike removes only the caller\'s like', async () => {
    await act(db, asService, `insert into public.likes (post_id, user_id) values ($1,$2),($1,$3)`, [POST1, U.normal, U.normal2]);
    // a stranger cannot remove someone else's like
    await expectZeroAffected(
      act(db, asUser(U.normal2), `delete from public.likes where post_id = $1 and user_id = $2`, [POST1, U.normal]),
    );
    const own = await act(db, asUser(U.normal), `delete from public.likes where post_id = $1 and user_id = $2`, [POST1, U.normal]);
    expect(own.affectedRows).toBe(1);
    // the other like is untouched
    const { rows } = await act(db, asAnon, `select user_id from public.likes where post_id = $1`, [POST1]);
    expect(rows.map((r: { user_id: string }) => r.user_id)).toEqual([U.normal2]);
    await act(db, asService, `delete from public.likes where post_id = $1`, [POST1]);
  });

  it('an admin CAN remove any like; anon has no INSERT/DELETE grant', async () => {
    await act(db, asService, `insert into public.likes (post_id, user_id) values ($1,$2)`, [POST1, U.normal]);
    const adm = await act(db, asUser(U.admin), `delete from public.likes where post_id = $1 and user_id = $2`, [POST1, U.normal]);
    expect(adm.affectedRows).toBe(1);
    await expectRejected(
      act(db, asAnon, `insert into public.likes (post_id, user_id) values ($1,$2)`, [POST1, U.normal]),
      /permission denied/i,
    );
  });
});
