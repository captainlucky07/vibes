/**
 * Phase 1 Step 9 — Artists domain, DB-level security proofs.
 *
 * Backs the assumptions the `services/artists` + `services/events` (event_artists)
 * Supabase providers rely on:
 *   - READ    : `*_select using(true)` — public.
 *   - INSERT   : `with check (user_id = auth.uid())` — a client cannot create a
 *              profile owned by someone else.
 *   - UPDATE   : `user_id = auth.uid() OR is_admin()`. Owner self-edit + admin
 *              override; a non-owner sees 0 rows.
 *   - `guard_pro_verification` : a non-privileged writer may only move
 *              `verification_status` `none|rejected -> pending`.
 *   - `guard_staff_assoc`      : a staff member may only set `association_status`
 *              to `pending` / `none`; `approved_by` / `approved_at` are server-only.
 *   - `event_artists` : only the row's `requested_by` (the promoter / venue that
 *              requested) or an admin may UPDATE — so the artist side must go
 *              through the `respondEventArtist` Edge Function.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows,
  U, VENUE1, ARTIST1, EVENT_PUB,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

const aid = () => 'aaaaaaaa-1111-4111-8111-' + Math.floor(Math.random() * 1e12).toString().padStart(12, '0');

/* ------------------------------------------------------------------ artists */

describe('artists — self access + IDOR', () => {
  it('anyone (incl. anon) can read artists', async () => {
    const { rows } = await act(db, asAnon, `select id from public.artists where id = $1`, [ARTIST1]);
    expect(rows).toHaveLength(1);
  });

  it('the owner CAN edit their own artist row', async () => {
    const r = await act(db, asUser(U.artist), `update public.artists set bio = 'new' where id = $1`, [ARTIST1]);
    expect(r.affectedRows).toBe(1);
  });

  it('a different user CANNOT edit it (0 rows — IDOR)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.artists set bio = 'stolen' where id = $1`, [ARTIST1]),
    );
  });

  it('a client cannot INSERT an artist owned by someone else (with-check)', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.artists (user_id, stage_name) values ($1, 'spoof')`, [U.normal2]),
      /row-level security/i,
    );
  });

  it('a client CAN insert their own artist row', async () => {
    const { rows } = await act(db, asUser(U.normal2),
      `insert into public.artists (user_id, stage_name) values ($1, 'Legit') returning id`, [U.normal2]);
    expect(rows).toHaveLength(1);
    await act(db, asService, `delete from public.artists where user_id = $1`, [U.normal2]);
  });

  it('an admin CAN edit any artist row', async () => {
    const r = await act(db, asUser(U.admin), `update public.artists set admin_feedback = 'hi' where id = $1`, [ARTIST1]);
    expect(r.affectedRows).toBe(1);
  });

  it('anon has no UPDATE grant at all', async () => {
    await expectRejected(
      act(db, asAnon, `update public.artists set bio = 'x' where id = $1`, [ARTIST1]),
      /permission denied/i,
    );
  });
});

describe('artists — verification_status transitions (guard_pro_verification)', () => {
  it('the owner CAN request verification (none -> pending)', async () => {
    await act(db, asService, `update public.artists set verification_status = 'none' where id = $1`, [ARTIST1]);
    const r = await act(db, asUser(U.artist),
      `update public.artists set verification_status = 'pending' where id = $1`, [ARTIST1]);
    expect(r.affectedRows).toBe(1);
  });

  it('the owner CANNOT self-verify (pending -> verified)', async () => {
    await expectRejected(
      act(db, asUser(U.artist), `update public.artists set verification_status = 'verified' where id = $1`, [ARTIST1]),
      /verification_status transition not permitted/i,
    );
  });

  it('the owner CANNOT jump none -> verified (privilege escalation)', async () => {
    await act(db, asService, `update public.artists set verification_status = 'none' where id = $1`, [ARTIST1]);
    await expectRejected(
      act(db, asUser(U.artist), `update public.artists set verification_status = 'verified' where id = $1`, [ARTIST1]),
      /transition not permitted/i,
    );
  });

  it('an ADMIN CAN set verification_status to any value', async () => {
    const r = await act(db, asUser(U.admin), `update public.artists set verification_status = 'verified' where id = $1`, [ARTIST1]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.artists set verification_status = 'none' where id = $1`, [ARTIST1]);
  });

  it('the service role (migration path) CAN set any value', async () => {
    const r = await act(db, asService, `update public.artists set verification_status = 'suspended' where id = $1`, [ARTIST1]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.artists set verification_status = 'none' where id = $1`, [ARTIST1]);
  });
});

/* ------------------------------------------------------- promoter_profiles */

describe('promoter_profiles — self access', () => {
  const PROMOTER1 = 'aaaaaaaa-0000-0000-0000-000000000002';
  it('the owner CAN edit; a stranger cannot; an admin can', async () => {
    const ok = await act(db, asUser(U.promoter), `update public.promoter_profiles set bio = 'events' where id = $1`, [PROMOTER1]);
    expect(ok.affectedRows).toBe(1);
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.promoter_profiles set bio = 'x' where id = $1`, [PROMOTER1]),
    );
    const adm = await act(db, asUser(U.admin), `update public.promoter_profiles set admin_feedback = 'k' where id = $1`, [PROMOTER1]);
    expect(adm.affectedRows).toBe(1);
  });
});

/* --------------------------------------------------------- staff_profiles */

describe('staff_profiles — association is set by the venue, not the staff member', () => {
  const staffRow = async (user: string, venue: string | null = null, assoc = 'none') => {
    const id = aid();
    await act(db, asService,
      `insert into public.staff_profiles (id, user_id, full_name, venue_id, association_status)
       values ($1,$2,'Test Staff',$3,$4)`, [id, user, venue, assoc]);
    return id;
  };

  it('the staff member CAN request an association (association_status -> pending)', async () => {
    const id = await staffRow(U.normal2);
    const r = await act(db, asUser(U.normal2),
      `update public.staff_profiles set venue_id = $1, association_status = 'pending' where id = $2`, [VENUE1, id]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `delete from public.staff_profiles where id = $1`, [id]);
  });

  it('the staff member CANNOT self-approve (guard_staff_assoc)', async () => {
    const id = await staffRow(U.normal2, VENUE1, 'pending');
    await expectRejected(
      act(db, asUser(U.normal2), `update public.staff_profiles set association_status = 'approved' where id = $1`, [id]),
      /association_status is set by the venue/i,
    );
    await act(db, asService, `delete from public.staff_profiles where id = $1`, [id]);
  });

  it('the staff member CANNOT set the approval fields (server-controlled)', async () => {
    const id = await staffRow(U.normal2, VENUE1, 'pending');
    await expectRejected(
      act(db, asUser(U.normal2),
        `update public.staff_profiles set approved_by = $1, approved_at = now() where id = $2`, [U.normal2, id]),
      /approval fields are server-controlled/i,
    );
    await act(db, asService, `delete from public.staff_profiles where id = $1`, [id]);
  });

  it('the venue owner CANNOT approve via a direct write (RLS: not their row) — needs the Edge Function', async () => {
    const id = await staffRow(U.normal, VENUE1, 'pending');
    await expectZeroAffected(
      act(db, asUser(U.owner1), `update public.staff_profiles set association_status = 'approved' where id = $1`, [id]),
    );
    // the service role (Edge Function path) CAN
    const r = await act(db, asService,
      `update public.staff_profiles set association_status = 'approved', approved_by = $1, approved_at = now(),
       verification_status = 'verified' where id = $2`, [U.owner1, id]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `delete from public.staff_profiles where id = $1`, [id]);
  });
});

/* ---------------------------------------------------------- event_artists */

describe('event_artists — lineup request + the artist response boundary', () => {
  it('the venue owner CAN request an artist for their event; a stranger cannot', async () => {
    const r = await act(db, asUser(U.owner1),
      `insert into public.event_artists (event_id, artist_id, requested_by) values ($1,$2,$3) returning id`,
      [EVENT_PUB, ARTIST1, U.owner1]);
    expect(r.rows).toHaveLength(1);
    const linkId = r.rows[0].id;

    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.event_artists (event_id, artist_id, requested_by) values ($1,$2,$3)`,
        [EVENT_PUB, ARTIST1, U.normal]),
      /row-level security/i,
    );

    // the ARTIST named on the row cannot confirm it via a direct write (not requested_by)
    await expectZeroAffected(
      act(db, asUser(U.artist), `update public.event_artists set status = 'confirmed' where id = $1`, [linkId]),
    );
    // the requester CAN edit it; the service role (Edge Function path) CAN set the status
    const svc = await act(db, asService,
      `update public.event_artists set status = 'confirmed', responded_at = now() where id = $1`, [linkId]);
    expect(svc.affectedRows).toBe(1);

    await act(db, asService, `delete from public.event_artists where id = $1`, [linkId]);
  });

  it('a client cannot request AS another user (requested_by must be self)', async () => {
    await expectRejected(
      act(db, asUser(U.owner1),
        `insert into public.event_artists (event_id, artist_id, requested_by) values ($1,$2,$3)`,
        [EVENT_PUB, ARTIST1, U.normal]),
      /row-level security/i,
    );
  });

  it('an admin CAN update any lineup row', async () => {
    const r = await act(db, asService,
      `insert into public.event_artists (event_id, artist_id, requested_by) values ($1,$2,$3) returning id`,
      [EVENT_PUB, ARTIST1, U.owner1]);
    const linkId = r.rows[0].id;
    const upd = await act(db, asUser(U.admin), `update public.event_artists set status = 'declined' where id = $1`, [linkId]);
    expect(upd.affectedRows).toBe(1);
    await act(db, asService, `delete from public.event_artists where id = $1`, [linkId]);
  });
});
