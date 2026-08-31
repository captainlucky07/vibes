/**
 * Phase 1 Step 11 — Posts domain, DB-level security proofs.
 *
 * Backs the `services/posts` Supabase provider:
 *   - READ    : `status='active' OR author_id=auth.uid() OR is_moderator()`.
 *   - INSERT   : `with check (author_id = auth.uid())`.
 *   - UPDATE / DELETE : author OR moderator.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows,
  U, VENUE1, POST1, POST2,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

const pid = () => 'dddddddd-1111-4111-8111-' + Math.floor(Math.random() * 1e12).toString().padStart(12, '0');

describe('posts — read visibility', () => {
  it('anon sees active posts, not hidden/removed', async () => {
    const id = pid();
    await act(db, asService, `insert into public.posts (id, author_id, caption, status) values ($1,$2,'secret','hidden')`, [id, U.normal]);
    await expectNoRows(act(db, asAnon, `select id from public.posts where id = $1`, [id]));
    const { rows } = await act(db, asAnon, `select id from public.posts where id = $1`, [POST1]);
    expect(rows).toHaveLength(1);
    await act(db, asService, `delete from public.posts where id = $1`, [id]);
  });
  it('the author sees their own hidden post; a stranger does not', async () => {
    const id = pid();
    await act(db, asService, `insert into public.posts (id, author_id, caption, status) values ($1,$2,'mine','hidden')`, [id, U.normal]);
    const author = await act(db, asUser(U.normal), `select id from public.posts where id = $1`, [id]);
    expect(author.rows).toHaveLength(1);
    await expectNoRows(act(db, asUser(U.normal2), `select id from public.posts where id = $1`, [id]));
    await act(db, asService, `delete from public.posts where id = $1`, [id]);
  });
  it('a moderator sees every post', async () => {
    const id = pid();
    await act(db, asService, `insert into public.posts (id, author_id, caption, status) values ($1,$2,'x','removed')`, [id, U.normal]);
    const { rows } = await act(db, asUser(U.mod), `select id from public.posts where id = $1`, [id]);
    expect(rows).toHaveLength(1);
    await act(db, asService, `delete from public.posts where id = $1`, [id]);
  });
});

describe('posts — self-only writes + IDOR', () => {
  it('a user CAN create a post as themselves; CANNOT as someone else (with-check)', async () => {
    const id = pid();
    const ok = await act(db, asUser(U.normal),
      `insert into public.posts (id, author_id, caption, venue_id) values ($1,$2,'hi',$3) returning id`, [id, U.normal, VENUE1]);
    expect(ok.rows).toHaveLength(1);
    await act(db, asService, `delete from public.posts where id = $1`, [id]);
    await expectRejected(
      act(db, asUser(U.normal), `insert into public.posts (author_id, caption) values ($1,'spoof')`, [U.normal2]),
      /row-level security/i,
    );
  });
  it('the author CAN edit/hide their post; a stranger cannot (0 rows)', async () => {
    const r = await act(db, asUser(U.normal), `update public.posts set caption = 'edited', status='hidden' where id = $1`, [POST1]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.posts set status='active' where id = $1`, [POST1]);
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.posts set caption = 'stolen' where id = $1`, [POST2]),
    );
  });
  it('the author CAN delete their post; a stranger cannot; a moderator can', async () => {
    const a = pid(); const b = pid();
    await act(db, asService, `insert into public.posts (id, author_id, caption) values ($1,$2,'a'),($3,$2,'b')`, [a, U.normal, b]);
    await expectZeroAffected(act(db, asUser(U.normal2), `delete from public.posts where id = $1`, [a]));
    const own = await act(db, asUser(U.normal), `delete from public.posts where id = $1`, [a]);
    expect(own.affectedRows).toBe(1);
    const mod = await act(db, asUser(U.mod), `delete from public.posts where id = $1`, [b]);
    expect(mod.affectedRows).toBe(1);
  });
  it('anon has no INSERT/UPDATE grant', async () => {
    await expectRejected(
      act(db, asAnon, `insert into public.posts (author_id, caption) values ($1,'x')`, [U.normal]),
      /permission denied/i,
    );
    await expectRejected(
      act(db, asAnon, `update public.posts set caption='x' where id = $1`, [POST1]),
      /permission denied/i,
    );
  });
});
