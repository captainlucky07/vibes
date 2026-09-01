/**
 * Phase 1 Step 16 — Bookings, DB-level RLS proofs (migration 0017, unchanged).
 *
 *   bookings_select / _insert / _update :
 *     is_admin() OR owns_venue(venue_id) OR customer_id = auth.uid()
 *   bookings_delete : admin only
 *   `owns_venue(v)` is true for ANY business_member of the venue's business, so a
 *   venue's staff can manage bookings too. `reference` is UNIQUE; `guests` > 0.
 *   No guard trigger, no privileged column.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected,
  U, VENUE1, VENUE2, EVENT_PUB,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

describe('bookings — who can create', () => {
  it('the venue owner can create a booking for their venue', async () => {
    const r = await act(db, asUser(U.owner1),
      `insert into public.bookings (venue_id, customer_name, booking_date, reference) values ($1,'A','2026-10-01','VB-OWN1') returning id`,
      [VENUE1]);
    expect(r.rows).toHaveLength(1);
  });

  it("a venue's business_staff can also create one (owns_venue = any member)", async () => {
    const r = await act(db, asUser(U.staff1),
      `insert into public.bookings (venue_id, customer_name, booking_date, reference) values ($1,'B','2026-10-02','VB-STAFF1') returning id`,
      [VENUE1]);
    expect(r.rows).toHaveLength(1);
  });

  it('a stranger cannot create a booking for a venue they do not own', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.bookings (venue_id, customer_name, booking_date, reference) values ($1,'C','2026-10-03','VB-NOPE')`,
        [VENUE1]),
      /row-level security/i,
    );
  });

  it('a customer CAN create their own booking (customer_id = auth.uid())', async () => {
    const r = await act(db, asUser(U.normal),
      `insert into public.bookings (venue_id, customer_id, customer_name, booking_date, reference) values ($1,$2,'C','2026-10-03','VB-CUST') returning id`,
      [VENUE1, U.normal]);
    expect(r.rows).toHaveLength(1);
  });

  it('a customer cannot create a booking as SOMEONE ELSE', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.bookings (venue_id, customer_id, customer_name, booking_date, reference) values ($1,$2,'C','2026-10-03','VB-SPOOF')`,
        [VENUE1, U.normal2]),
      /row-level security/i,
    );
  });

  it('anon cannot create a booking (table grant)', async () => {
    await expectRejected(
      act(db, asAnon,
        `insert into public.bookings (venue_id, customer_name, booking_date, reference) values ($1,'C','2026-10-03','VB-ANON')`,
        [VENUE1]),
      /permission denied|row-level security/i,
    );
  });
});

describe('bookings — constraints', () => {
  it('reference is unique', async () => {
    await act(db, asUser(U.owner1),
      `insert into public.bookings (venue_id, customer_name, booking_date, reference) values ($1,'A','2026-10-01','VB-UNIQ')`, [VENUE1]);
    await expectRejected(
      act(db, asUser(U.owner1),
        `insert into public.bookings (venue_id, customer_name, booking_date, reference) values ($1,'A','2026-10-01','VB-UNIQ')`, [VENUE1]),
      /duplicate key value|unique|bookings_reference/i,
    );
  });

  it('guests must be > 0', async () => {
    await expectRejected(
      act(db, asUser(U.owner1),
        `insert into public.bookings (venue_id, customer_name, booking_date, reference, guests) values ($1,'A','2026-10-01','VB-G0',0)`, [VENUE1]),
      /bookings_guests_chk|check constraint/i,
    );
  });

  it('an event on another venue is still storable (FK only checks events, not the pairing)', async () => {
    // the provider/UI pairs event to venue; the DB does not — a mismatch is a data
    // concern, not an RLS one. This just confirms the FK itself resolves.
    const r = await act(db, asUser(U.owner1),
      `insert into public.bookings (venue_id, event_id, customer_name, booking_date, reference) values ($1,$2,'A','2026-10-01','VB-EV') returning id`,
      [VENUE1, EVENT_PUB]);
    expect(r.rows).toHaveLength(1);
  });
});

describe('bookings — read isolation', () => {
  beforeAll(async () => {
    await act(db, asService,
      `insert into public.bookings (id, venue_id, customer_id, customer_name, booking_date, reference) values
        ('11111111-0000-0000-0000-0000000000b1', $1, null, 'V1 booking', '2026-11-01', 'VB-READ-V1'),
        ('11111111-0000-0000-0000-0000000000b2', $2, null, 'V2 booking', '2026-11-01', 'VB-READ-V2'),
        ('11111111-0000-0000-0000-0000000000b3', $1, $3, 'cust booking', '2026-11-01', 'VB-READ-CUST')`,
      [VENUE1, VENUE2, U.normal]);
  });

  it('the venue owner sees their venue’s bookings, not another venue’s', async () => {
    const mine = await act(db, asUser(U.owner1), `select reference from public.bookings where venue_id = $1`, [VENUE1]);
    expect(mine.rows.map((r: { reference: string }) => r.reference)).toEqual(
      expect.arrayContaining(['VB-READ-V1', 'VB-READ-CUST']),
    );
    const other = await act(db, asUser(U.owner1), `select reference from public.bookings where reference = 'VB-READ-V2'`);
    expect(other.rows).toHaveLength(0);
  });

  it('owner2 cannot see VENUE1’s bookings', async () => {
    const r = await act(db, asUser(U.owner2), `select reference from public.bookings where venue_id = $1`, [VENUE1]);
    expect(r.rows).toHaveLength(0);
  });

  it('a customer sees only their own booking', async () => {
    const r = await act(db, asUser(U.normal), `select reference from public.bookings`);
    const refs = r.rows.map((x: { reference: string }) => x.reference);
    expect(refs).toContain('VB-READ-CUST');
    expect(refs).not.toContain('VB-READ-V1');
  });

  it('an unrelated user sees nothing', async () => {
    const r = await act(db, asUser(U.normal2), `select reference from public.bookings where reference like 'VB-READ-%'`);
    expect(r.rows).toHaveLength(0);
  });

  it('anon sees nothing (no public read policy)', async () => {
    const r = await act(db, asAnon, `select count(*)::int n from public.bookings`);
    expect(r.rows[0].n).toBe(0);
  });
});

describe('bookings — update / delete', () => {
  it('the venue owner can update a booking’s status; a non-owner cannot', async () => {
    const b = await act(db, asService,
      `insert into public.bookings (venue_id, customer_name, booking_date, reference) values ($1,'A','2026-12-01','VB-UPD') returning id`, [VENUE1]);
    const id = b.rows[0].id;
    await expectZeroAffected(
      act(db, asUser(U.owner2), `update public.bookings set status = 'confirmed' where id = $1`, [id]),
    );
    const ok = await act(db, asUser(U.owner1), `update public.bookings set status = 'confirmed' where id = $1`, [id]);
    expect(ok.affectedRows).toBe(1);
  });

  it('the customer can update their own booking', async () => {
    const b = await act(db, asService,
      `insert into public.bookings (venue_id, customer_id, customer_name, booking_date, reference) values ($1,$2,'A','2026-12-02','VB-UPD-C') returning id`,
      [VENUE1, U.normal]);
    const ok = await act(db, asUser(U.normal), `update public.bookings set notes = 'moved to 9pm' where id = $1`, [b.rows[0].id]);
    expect(ok.affectedRows).toBe(1);
  });

  it('a venue owner cannot DELETE a booking (admin only); an admin can', async () => {
    const b = await act(db, asService,
      `insert into public.bookings (venue_id, customer_name, booking_date, reference) values ($1,'A','2026-12-03','VB-DEL') returning id`, [VENUE1]);
    const id = b.rows[0].id;
    await expectZeroAffected(
      act(db, asUser(U.owner1), `delete from public.bookings where id = $1`, [id]),
    );
    const adm = await act(db, asUser(U.admin), `delete from public.bookings where id = $1`, [id]);
    expect(adm.affectedRows).toBe(1);
  });

  it('an admin can read and update any booking', async () => {
    const b = await act(db, asService,
      `insert into public.bookings (venue_id, customer_name, booking_date, reference) values ($1,'A','2026-12-04','VB-ADM') returning id`, [VENUE2]);
    const seen = await act(db, asUser(U.admin), `select id from public.bookings where id = $1`, [b.rows[0].id]);
    expect(seen.rows).toHaveLength(1);
    const upd = await act(db, asUser(U.admin), `update public.bookings set status = 'completed' where id = $1`, [b.rows[0].id]);
    expect(upd.affectedRows).toBe(1);
  });
});
