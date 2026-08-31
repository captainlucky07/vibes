/**
 * Phase 1 Step 10 — Reviews domain, DB-level security proofs.
 *
 * Backs the `services/reviews` Supabase provider:
 *   - READ    : `status='active' OR author_id=auth.uid() OR is_moderator()`
 *              — a hidden review is invisible to non-authors.
 *   - INSERT   : `with check (author_id = auth.uid())`.
 *   - UPDATE / DELETE : author OR moderator.
 *   - `unique(venue_id, author_id) where deleted_at is null` (one active review
 *     per author per venue); `CHECK (rating between 1 and 5)`.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows,
  U, VENUE1, VENUE2,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

const mkReview = (who: string, venue: string, rating = 4, body = 'ok', status = 'active') =>
  act(db, asService,
    `insert into public.reviews (venue_id, author_id, rating, body, status) values ($1,$2,$3,$4,$5) returning id`,
    [venue, who, rating, body, status]);

describe('reviews — self-only writes', () => {
  it('a user CAN review a venue as themselves; CANNOT review AS someone else', async () => {
    const r = await act(db, asUser(U.normal),
      `insert into public.reviews (venue_id, author_id, rating, body) values ($1,$2,5,'great') returning id`, [VENUE1, U.normal]);
    expect(r.rows).toHaveLength(1);
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.reviews (venue_id, author_id, rating, body) values ($1,$2,5,'spoof')`, [VENUE2, U.normal2]),
      /row-level security/i,
    );
    await act(db, asService, `delete from public.reviews where author_id in ($1,$2)`, [U.normal, U.normal2]);
  });

  it('a rating outside 1–5 is rejected by the CHECK', async () => {
    await expectRejected(
      act(db, asUser(U.normal), `insert into public.reviews (venue_id, author_id, rating) values ($1,$2,9)`, [VENUE1, U.normal]),
      /reviews_rating_chk|check constraint/i,
    );
  });

  it('a second active review for the same (venue, author) is rejected', async () => {
    await mkReview(U.normal, VENUE1);
    await expectRejected(
      act(db, asUser(U.normal), `insert into public.reviews (venue_id, author_id, rating, body) values ($1,$2,3,'again')`, [VENUE1, U.normal]),
      /duplicate key value|unique/i,
    );
    await act(db, asService, `delete from public.reviews where author_id = $1`, [U.normal]);
  });

  it('anon has no INSERT grant; anon reads active reviews only', async () => {
    await mkReview(U.normal, VENUE1, 4, 'visible', 'active');
    await mkReview(U.normal2, VENUE1, 2, 'secret', 'hidden');
    const { rows } = await act(db, asAnon, `select body from public.reviews where venue_id = $1 order by body`, [VENUE1]);
    expect(rows.map((r: { body: string }) => r.body)).toEqual(['visible']);
    await expectRejected(
      act(db, asAnon, `insert into public.reviews (venue_id, author_id, rating) values ($1,$2,3)`, [VENUE1, U.normal]),
      /permission denied/i,
    );
    await act(db, asService, `delete from public.reviews where venue_id = $1`, [VENUE1]);
  });
});

describe('reviews — hidden visibility + moderator', () => {
  it('a hidden review is invisible to a stranger, visible to its author and a moderator', async () => {
    const r = await mkReview(U.normal, VENUE1, 2, 'meh', 'hidden');
    const id = r.rows[0].id;
    await expectNoRows(act(db, asUser(U.normal2), `select id from public.reviews where id = $1`, [id]));
    const author = await act(db, asUser(U.normal), `select id from public.reviews where id = $1`, [id]);
    expect(author.rows).toHaveLength(1);
    const mod = await act(db, asUser(U.mod), `select id from public.reviews where id = $1`, [id]);
    expect(mod.rows).toHaveLength(1);
    await act(db, asService, `delete from public.reviews where id = $1`, [id]);
  });

  it('the author CAN edit/delete their review; a stranger cannot; a moderator can', async () => {
    const r = await mkReview(U.normal, VENUE1, 3, 'v1');
    const id = r.rows[0].id;

    const ownEdit = await act(db, asUser(U.normal), `update public.reviews set body = 'v2' where id = $1`, [id]);
    expect(ownEdit.affectedRows).toBe(1);
    await expectZeroAffected(
      act(db, asUser(U.normal2), `update public.reviews set body = 'stolen' where id = $1`, [id]),
    );
    const modEdit = await act(db, asUser(U.mod), `update public.reviews set status = 'hidden' where id = $1`, [id]);
    expect(modEdit.affectedRows).toBe(1);

    await expectZeroAffected(
      act(db, asUser(U.normal2), `delete from public.reviews where id = $1`, [id]),
    );
    const del = await act(db, asUser(U.normal), `delete from public.reviews where id = $1`, [id]);
    expect(del.affectedRows).toBe(1);
  });
});
