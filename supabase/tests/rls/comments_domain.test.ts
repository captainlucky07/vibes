/**
 * Phase 1 Step 11 — Comments domain, DB-level security proofs.
 *
 * Backs the `services/comments` Supabase provider:
 *   - READ    : `status='active' OR author_id=auth.uid() OR is_moderator()`.
 *   - INSERT   : `with check (author_id = auth.uid())`; `post_id` is a real FK.
 *   - UPDATE / DELETE : author OR moderator.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows,
  U, POST1, POST2,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

const mkComment = (author: string, post: string, body = 'nice', status = 'active') =>
  act(db, asService,
    `insert into public.comments (post_id, author_id, body, status) values ($1,$2,$3,$4) returning id`,
    [post, author, body, status]);

describe('comments — self-only writes + post relationship', () => {
  it('a user CAN comment as themselves; CANNOT as someone else', async () => {
    const r = await act(db, asUser(U.normal),
      `insert into public.comments (post_id, author_id, body) values ($1,$2,'hi') returning id, post_id`, [POST1, U.normal]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].post_id).toBe(POST1);
    await act(db, asService, `delete from public.comments where author_id = $1`, [U.normal]);

    await expectRejected(
      act(db, asUser(U.normal), `insert into public.comments (post_id, author_id, body) values ($1,$2,'spoof')`, [POST1, U.normal2]),
      /row-level security/i,
    );
  });

  it('a comment cannot reference a non-existent post (FK)', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.comments (post_id, author_id, body) values ('dddddddd-9999-4999-8999-999999999999',$1,'x')`, [U.normal]),
      /foreign key|violates/i,
    );
  });

  it('anon has no INSERT grant; anon reads active comments only', async () => {
    await mkComment(U.normal, POST1, 'visible', 'active');
    await mkComment(U.normal2, POST1, 'gone', 'removed');
    const { rows } = await act(db, asAnon, `select body from public.comments where post_id = $1 order by body`, [POST1]);
    expect(rows.map((r: { body: string }) => r.body)).toEqual(['visible']);
    await expectRejected(
      act(db, asAnon, `insert into public.comments (post_id, author_id, body) values ($1,$2,'x')`, [POST1, U.normal]),
      /permission denied/i,
    );
    await act(db, asService, `delete from public.comments where post_id = $1`, [POST1]);
  });
});

describe('comments — visibility + ownership', () => {
  it('a removed comment is invisible to a stranger, visible to its author + a moderator', async () => {
    const r = await mkComment(U.normal, POST1, 'meh', 'removed');
    const id = r.rows[0].id;
    await expectNoRows(act(db, asUser(U.normal2), `select id from public.comments where id = $1`, [id]));
    const author = await act(db, asUser(U.normal), `select id from public.comments where id = $1`, [id]);
    expect(author.rows).toHaveLength(1);
    const mod = await act(db, asUser(U.mod), `select id from public.comments where id = $1`, [id]);
    expect(mod.rows).toHaveLength(1);
    await act(db, asService, `delete from public.comments where id = $1`, [id]);
  });

  it('the author CAN edit/delete their comment; a stranger cannot; a moderator can', async () => {
    const r = await mkComment(U.normal, POST2, 'v1');
    const id = r.rows[0].id;
    const own = await act(db, asUser(U.normal), `update public.comments set body='v2' where id = $1`, [id]);
    expect(own.affectedRows).toBe(1);
    await expectZeroAffected(act(db, asUser(U.normal2), `update public.comments set body='stolen' where id = $1`, [id]));
    const mod = await act(db, asUser(U.mod), `update public.comments set status='removed' where id = $1`, [id]);
    expect(mod.affectedRows).toBe(1);
    await expectZeroAffected(act(db, asUser(U.normal2), `delete from public.comments where id = $1`, [id]));
    const del = await act(db, asUser(U.normal), `delete from public.comments where id = $1`, [id]);
    expect(del.affectedRows).toBe(1);
  });
});
