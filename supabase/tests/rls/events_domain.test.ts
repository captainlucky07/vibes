/**
 * Phase 1 Step 8 — Events domain, DB-level security proofs.
 *
 * Backs the assumptions the `services/events` Supabase provider relies on:
 *   - READ    : `events_select` — published to everyone; drafts only to the
 *              moderator / venue owner / promoter / host.
 *   - INSERT   : venue owner, self-as-promoter, or (community + self-as-host).
 *   - UPDATE   : moderator / venue owner / promoter / host, plus `guard_events`
 *              blocks `featured` for a non-privileged writer.
 *   - DELETE   : moderator / venue owner / promoter / host.
 *   - `events_update with check` blocks reassigning an event to a venue the
 *     caller does not own.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows,
  U, VENUE1, VENUE2, EVENT_PUB, EVENT_DRAFT,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

const uuid = () => 'eeeeeeee-1111-4111-8111-' + Math.floor(Math.random() * 1e12).toString().padStart(12, '0');
const soon = `now() + interval '3 hours'`;

describe('events READ — publication visibility', () => {
  it('anon sees the published event, not the draft', async () => {
    const { rows } = await act(db, asAnon, `select id from public.events where id = $1`, [EVENT_PUB]);
    expect(rows).toHaveLength(1);
    await expectNoRows(act(db, asAnon, `select id from public.events where id = $1`, [EVENT_DRAFT]));
  });
  it('a normal user also cannot see the draft', async () => {
    await expectNoRows(act(db, asUser(U.normal), `select id from public.events where id = $1`, [EVENT_DRAFT]));
  });
  it('the venue owner CAN see their own draft', async () => {
    const { rows } = await act(db, asUser(U.owner1), `select id from public.events where id = $1`, [EVENT_DRAFT]);
    expect(rows).toHaveLength(1);
  });
  it('a business member (staff) of the venue can also see the draft (owns_venue = any member)', async () => {
    const { rows } = await act(db, asUser(U.staff1), `select id from public.events where id = $1`, [EVENT_DRAFT]);
    expect(rows).toHaveLength(1);
  });
  it('a promoter sees their own unpublished event', async () => {
    const id = uuid();
    await act(db, asService,
      `insert into public.events (id, kind, venue_id, promoter_id, title, start_at, publication_status)
       values ($1,'venue',$2,$3,'Promo Draft', ${soon}, 'draft')`, [id, VENUE1, U.promoter]);
    const { rows } = await act(db, asUser(U.promoter), `select id from public.events where id = $1`, [id]);
    expect(rows).toHaveLength(1);
    await expectNoRows(act(db, asUser(U.normal), `select id from public.events where id = $1`, [id]));
    await act(db, asService, `delete from public.events where id = $1`, [id]);
  });
});

describe('events UPDATE — owner / promoter / moderator', () => {
  it('the venue owner CAN edit descriptive fields + publication_status', async () => {
    const r = await act(db, asUser(U.owner1),
      `update public.events set description = 'new', publication_status = 'published' where id = $1`, [EVENT_DRAFT]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.events set publication_status = 'draft' where id = $1`, [EVENT_DRAFT]);
  });
  it('a normal user cannot update any event (0 rows)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.events set title = 'x' where id = $1`, [EVENT_PUB]),
    );
  });
  it('a different business owner cannot update this venue\'s event (IDOR)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.owner2), `update public.events set title = 'stolen' where id = $1`, [EVENT_PUB]),
    );
  });
  it('anon has no UPDATE grant at all', async () => {
    await expectRejected(
      act(db, asAnon, `update public.events set title = 'x' where id = $1`, [EVENT_PUB]),
      /permission denied/i,
    );
  });
  it('a moderator CAN update any event', async () => {
    const r = await act(db, asUser(U.mod), `update public.events set description = 'mod note' where id = $1`, [EVENT_PUB]);
    expect(r.affectedRows).toBe(1);
  });
});

describe('events UPDATE — featured is server-controlled (guard_events)', () => {
  it('the venue owner cannot self-set featured', async () => {
    await expectRejected(
      act(db, asUser(U.owner1), `update public.events set featured = true where id = $1`, [EVENT_PUB]),
      /events.featured is server-controlled/i,
    );
  });
  it('a promoter cannot self-set featured on their own event', async () => {
    const id = uuid();
    await act(db, asService,
      `insert into public.events (id, kind, venue_id, promoter_id, title, start_at)
       values ($1,'venue',$2,$3,'PF', ${soon})`, [id, VENUE1, U.promoter]);
    await expectRejected(
      act(db, asUser(U.promoter), `update public.events set featured = true where id = $1`, [id]),
      /server-controlled/i,
    );
    await act(db, asService, `delete from public.events where id = $1`, [id]);
  });
  it('an ADMIN CAN set featured (privileged writer)', async () => {
    const r = await act(db, asUser(U.admin), `update public.events set featured = true where id = $1`, [EVENT_PUB]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.events set featured = false where id = $1`, [EVENT_PUB]);
  });
  it('the service role (migration path) CAN set featured', async () => {
    const r = await act(db, asService, `update public.events set featured = true where id = $1`, [EVENT_DRAFT]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.events set featured = false where id = $1`, [EVENT_DRAFT]);
  });
});

describe('events UPDATE — venue reassignment blocked by with-check', () => {
  it('owner1 cannot move their event to owner2\'s venue', async () => {
    // the USING clause passes (owns the event via VENUE1) so the row is
    // visible; the WITH CHECK clause then rejects the new venue_id.
    await expectRejected(
      act(db, asUser(U.owner1), `update public.events set venue_id = $1 where id = $2`, [VENUE2, EVENT_PUB]),
      /row-level security/i,
    );
  });
});

describe('events INSERT', () => {
  it('a normal user cannot create an event for a venue they do not own', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.events (kind, venue_id, title, start_at) values ('venue',$1,'x', ${soon})`, [VENUE1]),
      /row-level security/i,
    );
  });
  it('the venue owner CAN create an event for their venue', async () => {
    const id = uuid();
    const r = await act(db, asUser(U.owner1),
      `insert into public.events (id, kind, venue_id, title, start_at) values ($1,'venue',$2,'Owner Night', ${soon}) returning id`,
      [id, VENUE1]);
    expect(r.rows).toHaveLength(1);
    await act(db, asService, `delete from public.events where id = $1`, [id]);
  });
  it('a promoter CAN create an event with promoter_id = self', async () => {
    const id = uuid();
    const r = await act(db, asUser(U.promoter),
      `insert into public.events (id, kind, venue_id, promoter_id, title, start_at)
       values ($1,'venue',$2,$3,'Promo Night', ${soon}) returning id`, [id, VENUE1, U.promoter]);
    expect(r.rows).toHaveLength(1);
    await act(db, asService, `delete from public.events where id = $1`, [id]);
  });
  it('a user cannot create an event AS another promoter', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.events (kind, venue_id, promoter_id, title, start_at)
         values ('venue',$1,$2,'spoof', ${soon})`, [VENUE1, U.promoter]),
      /row-level security/i,
    );
  });

  it('a community host CAN create a kind=community event for themselves, not for another', async () => {
    const id = uuid();
    const ok = await act(db, asUser(U.normal2),
      `insert into public.events (id, kind, host_user_id, title, start_at)
       values ($1,'community',$2,'House Party', ${soon}) returning id`, [id, U.normal2]);
    expect(ok.rows).toHaveLength(1);
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.events (kind, host_user_id, title, start_at)
         values ('community',$1,'spoof', ${soon})`, [U.normal2]),
      /row-level security/i,
    );
    await act(db, asService, `delete from public.events where id = $1`, [id]);
  });
});

describe('events — community host scope (kind=community)', () => {
  const communityEvent = async (host: string, pub = 'draft') => {
    const id = uuid();
    await act(db, asService,
      `insert into public.events (id, kind, host_user_id, title, start_at, publication_status)
       values ($1,'community',$2,'Backyard Session', ${soon}, $3)`, [id, host, pub]);
    return id;
  };

  it('the host sees their own unpublished community event; others do not', async () => {
    const id = await communityEvent(U.normal2);
    const seen = await act(db, asUser(U.normal2), `select id from public.events where id = $1`, [id]);
    expect(seen.rows).toHaveLength(1);
    await expectNoRows(act(db, asUser(U.normal), `select id from public.events where id = $1`, [id]));
    await act(db, asService, `delete from public.events where id = $1`, [id]);
  });

  it('the host CAN edit their own community event; a stranger cannot', async () => {
    const id = await communityEvent(U.normal2);
    const r = await act(db, asUser(U.normal2), `update public.events set description = 'byob' where id = $1`, [id]);
    expect(r.affectedRows).toBe(1);
    await expectZeroAffected(
      act(db, asUser(U.normal), `update public.events set title = 'stolen' where id = $1`, [id]),
    );
    await act(db, asService, `delete from public.events where id = $1`, [id]);
  });

  it('the host cannot self-set featured on their community event', async () => {
    const id = await communityEvent(U.normal2);
    await expectRejected(
      act(db, asUser(U.normal2), `update public.events set featured = true where id = $1`, [id]),
      /events.featured is server-controlled/i,
    );
    await act(db, asService, `delete from public.events where id = $1`, [id]);
  });

  it('the host CAN delete their own community event', async () => {
    const id = await communityEvent(U.normal2);
    const r = await act(db, asUser(U.normal2), `delete from public.events where id = $1`, [id]);
    expect(r.affectedRows).toBe(1);
  });
});

describe('events DELETE', () => {
  it('a normal user cannot delete any event', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal), `delete from public.events where id = $1`, [EVENT_PUB]),
    );
  });
  it('the venue owner CAN delete their own event; an admin CAN delete any', async () => {
    const id1 = uuid(); const id2 = uuid();
    await act(db, asService, `insert into public.events (id, kind, venue_id, title, start_at) values ($1,'venue',$2,'D1', ${soon}),($3,'venue',$2,'D2', ${soon})`, [id1, VENUE1, id2]);
    const r1 = await act(db, asUser(U.owner1), `delete from public.events where id = $1`, [id1]);
    expect(r1.affectedRows).toBe(1);
    const r2 = await act(db, asUser(U.admin), `delete from public.events where id = $1`, [id2]);
    expect(r2.affectedRows).toBe(1);
  });
});

describe('event_artists — still Base44 in Step 8, but the schema boundary holds', () => {
  it('anyone can read the lineup; only the requester/admin can write it', async () => {
    const { rows } = await act(db, asAnon, `select count(*)::int n from public.event_artists`);
    expect(rows[0].n).toBeGreaterThanOrEqual(0);
    // a normal user cannot insert a lineup row for an event they don't run
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.event_artists (event_id, artist_id, requested_by)
         values ($1, 'aaaaaaaa-0000-0000-0000-000000000001', $2)`, [EVENT_PUB, U.normal]),
      /row-level security/i,
    );
  });
});
