import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows,
  U, BIZ1, BIZ2, VENUE1, VENUE2, EVENT_PUB, EVENT_DRAFT, ARTIST1,
  POST1, POST2, VREQ1, VDOC1,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

// A throwaway uuid per call so mutating positive tests don't collide.
const uuid = () =>
  '11111111-1111-1111-1111-' + Math.floor(Math.random() * 1e12).toString().padStart(12, '0');

describe('schema sanity', () => {
  it('every public table has RLS enabled', async () => {
    const { rows } = await act(db, asService,
      `select tablename from pg_tables t
         join pg_class c on c.relname = t.tablename and c.relnamespace = 'public'::regnamespace
        where t.schemaname = 'public' and c.relrowsecurity = false`);
    expect(rows.map((r: any) => r.tablename)).toEqual([]);
  });

  it('seed loaded', async () => {
    const { rows } = await act(db, asService, `select count(*)::int n from public.venues`);
    expect(rows[0].n).toBe(2);
  });
});

describe('1 · normal user attempting admin escalation', () => {
  it('cannot insert a user_roles row for itself', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.user_roles (user_id, role) values ($1, 'admin')`, [U.normal]),
      /row-level security/i,
    );
  });
  it('cannot insert a moderator grant either', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.user_roles (user_id, role) values ($1, 'moderator')`, [U.normal]),
      /row-level security/i,
    );
  });
  it('is_admin() is false for a normal user', async () => {
    const { rows } = await act(db, asUser(U.normal), `select public.is_admin() a`);
    expect(rows[0].a).toBe(false);
  });
});

describe('2 · normal user modifying another / their own profile directly', () => {
  it('cannot update another user profile', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.profiles set display_name = 'hacked' where id = $1`, [U.normal2]),
    );
  });
  it('cannot even update their OWN profile via direct SQL (fn-only)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.profiles set bio = 'x' where id = $1`, [U.normal]),
    );
  });
  it('cannot read another full profile row', async () => {
    await expectNoRows(
      act(db, asUser(U.normal), `select * from public.profiles where id = $1`, [U.normal2]),
    );
  });
  it('CAN read the public projection of anyone', async () => {
    const { rows } = await act(db, asUser(U.normal),
      `select id, display_name from public.profiles_public where id = $1`, [U.normal2]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('coin_balance');
  });
});

describe('3 · coin_balance manipulation', () => {
  it('normal user direct update of own coin_balance affects 0 rows (no self-update policy)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.profiles set coin_balance = 999999 where id = $1`, [U.normal]),
    );
  });
  it('even service-role update trips the guard trigger unless privileged path', async () => {
    // service_role IS privileged -> allowed; assert it works so the fn path is not broken
    const r = await act(db, asService,
      `update public.profiles set coin_balance = 40 where id = $1`, [U.normal]);
    expect(r.affectedRows).toBe(1);
    // put it back
    await act(db, asService, `update public.profiles set coin_balance = 30 where id = $1`, [U.normal]);
  });
});

describe('4 · reward_ledger insertion by a client', () => {
  it('normal user cannot insert a ledger entry', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.reward_ledger (user_id, delta, reason, balance_after)
         values ($1, 100000, 'promo', 100030)`, [U.normal]),
      /row-level security/i,
    );
  });
  it('admin (authenticated) also cannot insert a ledger entry — service only', async () => {
    await expectRejected(
      act(db, asUser(U.admin),
        `insert into public.reward_ledger (user_id, delta, reason, balance_after)
         values ($1, 100000, 'promo', 100030)`, [U.normal]),
      /row-level security/i,
    );
  });
  it('service role CAN insert (the awardCheckInCoins path)', async () => {
    const r = await act(db, asService,
      `insert into public.reward_ledger (user_id, delta, reason, balance_after)
       values ($1, 10, 'check_in', 40) returning id`, [U.normal]);
    expect(r.rows).toHaveLength(1);
  });
});

describe('5 · business staff modifying owner-only data', () => {
  it('staff cannot update the business record', async () => {
    await expectZeroAffected(
      act(db, asUser(U.staff1),
        `update public.businesses set legal_name = 'Renamed' where id = $1`, [BIZ1]),
    );
  });
  it('staff cannot change their own membership role to owner (RLS: 0 rows)', async () => {
    // business_members_update USING requires business_owner -> row is invisible to staff
    await expectZeroAffected(
      act(db, asUser(U.staff1),
        `update public.business_members set role = 'business_owner'
          where business_id = $1 and user_id = $2`, [BIZ1, U.staff1]),
    );
    const { rows } = await act(db, asService,
      `select role from public.business_members where business_id = $1 and user_id = $2`,
      [BIZ1, U.staff1]);
    expect(rows[0].role).toBe('business_staff');
  });
  it('staff cannot insert an owner membership into another business', async () => {
    await expectRejected(
      act(db, asUser(U.staff1),
        `insert into public.business_members (business_id, user_id, role)
         values ($1, $2, 'business_owner')`, [BIZ2, U.staff1]),
      /row-level security/i,
    );
  });
});

describe('6 & 7 · venue owner self-setting verified / featured', () => {
  it('owner cannot set verified = true (guard trigger)', async () => {
    await expectRejected(
      act(db, asUser(U.owner1),
        `update public.venues set verified = true where id = $1`, [VENUE1]),
      /verified is server-controlled/i,
    );
  });
  it('owner cannot set featured = true', async () => {
    await expectRejected(
      act(db, asUser(U.owner1),
        `update public.venues set featured = true where id = $1`, [VENUE1]),
      /featured is server-controlled/i,
    );
  });
  it('owner cannot set subscription_tier', async () => {
    await expectRejected(
      act(db, asUser(U.owner1),
        `update public.venues set subscription_tier = 'premium' where id = $1`, [VENUE1]),
      /subscription_tier is server-controlled/i,
    );
  });
  it('owner CAN update allowed venue fields', async () => {
    const r = await act(db, asUser(U.owner1),
      `update public.venues set description = 'best in town' where id = $1`, [VENUE1]);
    expect(r.affectedRows).toBe(1);
  });
  it('the setVenueVerified/admin path DOES work (service role)', async () => {
    const r = await act(db, asService,
      `update public.venues set verified = true where id = $1`, [VENUE1]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.venues set verified = false where id = $1`, [VENUE1]);
  });
});

describe('8 · non-owner modifying a venue', () => {
  it('owner2 (different business) cannot update venue1', async () => {
    await expectZeroAffected(
      act(db, asUser(U.owner2),
        `update public.venues set name = 'stolen' where id = $1`, [VENUE1]),
    );
  });
  it('a normal user cannot update any venue', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.venues set name = 'stolen' where id = $1`, [VENUE1]),
    );
  });
  it('anon cannot update a venue (no UPDATE grant at all)', async () => {
    await expectRejected(
      act(db, asAnon, `update public.venues set name = 'stolen' where id = $1`, [VENUE1]),
      /permission denied/i,
    );
  });
});

describe('9 · non-moderator attempting moderation', () => {
  it('normal user cannot insert a moderation_actions row', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.moderation_actions (target_type, target_id, action)
         values ('post', $1, 'remove')`, [POST2]),
      /row-level security/i,
    );
  });
  it('normal user cannot set another post to removed', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.posts set status = 'removed' where id = $1`, [POST2]),
    );
  });
  it('moderator CAN hide a post', async () => {
    const r = await act(db, asUser(U.mod),
      `update public.posts set status = 'hidden' where id = $1`, [POST1]);
    expect(r.affectedRows).toBe(1);
    await act(db, asService, `update public.posts set status = 'active' where id = $1`, [POST1]);
  });
});

describe('10 · non-admin attempting admin actions', () => {
  it('normal user cannot change plan pricing', async () => {
    await expectZeroAffected(
      act(db, asUser(U.normal),
        `update public.subscription_plans set price_zar = 0 where code = 'pro'`),
    );
  });
  it('normal user cannot insert an audit log', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.audit_logs (action, entity_type) values ('x','y')`),
      /row-level security/i,
    );
  });
  it('even admin (authenticated) cannot write audit_logs directly — service only', async () => {
    await expectRejected(
      act(db, asUser(U.admin),
        `insert into public.audit_logs (action, entity_type) values ('x','y')`),
      /row-level security/i,
    );
  });
  it('admin CAN change plan pricing', async () => {
    const r = await act(db, asUser(U.admin),
      `update public.subscription_plans set price_zar = 599 where code = 'pro'`);
    expect(r.affectedRows).toBe(1);
  });
});

describe('11 & 12 · verification document access', () => {
  it('anon cannot read verification_documents at all', async () => {
    await expectNoRows(act(db, asAnon, `select * from public.verification_documents`));
  });
  it('an unrelated user cannot read a verification document', async () => {
    await expectNoRows(
      act(db, asUser(U.normal2), `select * from public.verification_documents where id = $1`, [VDOC1]),
    );
  });
  it('owner2 (different business) cannot read biz1 verification docs', async () => {
    await expectNoRows(
      act(db, asUser(U.owner2), `select * from public.verification_documents where id = $1`, [VDOC1]),
    );
  });
  it('the uploader CAN read their own document', async () => {
    const { rows } = await act(db, asUser(U.owner1),
      `select * from public.verification_documents where id = $1`, [VDOC1]);
    expect(rows).toHaveLength(1);
  });
  it('admin CAN read any document', async () => {
    const { rows } = await act(db, asUser(U.admin),
      `select * from public.verification_documents where id = $1`, [VDOC1]);
    expect(rows).toHaveLength(1);
  });
  it('verification_requests are private to subject owner + admin', async () => {
    await expectNoRows(
      act(db, asUser(U.normal), `select * from public.verification_requests where id = $1`, [VREQ1]),
    );
    const { rows } = await act(db, asUser(U.owner1),
      `select * from public.verification_requests where id = $1`, [VREQ1]);
    expect(rows).toHaveLength(1);
  });
});

describe('13 · reward ledger is immutable', () => {
  it('service role cannot UPDATE a ledger row', async () => {
    await expectRejected(
      act(db, asService, `update public.reward_ledger set delta = 999 where user_id = $1`, [U.normal]),
      /append-only/i,
    );
  });
  it('service role cannot DELETE a ledger row', async () => {
    await expectRejected(
      act(db, asService, `delete from public.reward_ledger where user_id = $1`, [U.normal]),
      /append-only/i,
    );
  });
  it('admin cannot mutate the ledger (no UPDATE policy -> 0 rows)', async () => {
    await expectZeroAffected(
      act(db, asUser(U.admin), `update public.reward_ledger set delta = 1 where user_id = $1`, [U.normal]),
    );
  });
});

describe('14 · check-in direct insertion', () => {
  it('normal user cannot insert a check_in', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.check_ins (user_id, venue_id) values ($1, $2)`, [U.normal, VENUE1]),
      /row-level security/i,
    );
  });
  it('service role CAN insert a check_in (awardCheckInCoins path)', async () => {
    const r = await act(db, asService,
      `insert into public.check_ins (user_id, venue_id, coins_awarded)
       values ($1, $2, 0) returning id`, [U.normal2, VENUE1]);
    expect(r.rows).toHaveLength(1);
  });
  it('check_ins are publicly readable (counts feed "Most Checked-In")', async () => {
    const { rows } = await act(db, asAnon, `select count(*)::int n from public.check_ins`);
    expect(rows[0].n).toBeGreaterThanOrEqual(1);
  });
});

describe('15 & 16 · user_roles insertion / modification / deletion', () => {
  it('no client role can insert into user_roles', async () => {
    // anon has no INSERT grant -> "permission denied"; authenticated roles have
    // the grant but no policy -> "violates row-level security policy". Both block.
    for (const who of [asAnon, asUser(U.normal), asUser(U.owner1), asUser(U.mod), asUser(U.admin)]) {
      await expectRejected(
        act(db, who, `insert into public.user_roles (user_id, role) values ($1,'admin')`, [U.normal2]),
        /row-level security|permission denied/i,
      );
    }
  });
  it('no client role can update user_roles', async () => {
    await expectZeroAffected(
      act(db, asUser(U.admin), `update public.user_roles set role = 'admin' where user_id = $1`, [U.mod]),
    );
  });
  it('no client role can delete user_roles', async () => {
    await expectZeroAffected(
      act(db, asUser(U.admin), `delete from public.user_roles where user_id = $1`, [U.mod]),
    );
    // still there
    const { rows } = await act(db, asService, `select * from public.user_roles where user_id = $1`, [U.mod]);
    expect(rows).toHaveLength(1);
  });
});

describe('17 · business membership escalation', () => {
  it('owner1 CAN change a staff member role (legit)', async () => {
    const r = await act(db, asUser(U.owner1),
      `update public.business_members set role = 'business_staff'
        where business_id = $1 and user_id = $2`, [BIZ1, U.staff1]);
    expect(r.affectedRows).toBe(1);
  });
  it('staff cannot escalate a peer', async () => {
    await expectZeroAffected(
      act(db, asUser(U.staff1),
        `update public.business_members set role = 'business_owner'
          where business_id = $1 and user_id = $2`, [BIZ1, U.owner1]),
    );
  });
  it('a normal user cannot join a business as owner', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.business_members (business_id, user_id, role)
         values ($1, $2, 'business_owner')`, [BIZ1, U.normal]),
      /row-level security/i,
    );
  });
  it('a business owner cannot repoint a membership to another user (guard trigger)', async () => {
    await expectRejected(
      act(db, asUser(U.owner1),
        `update public.business_members set user_id = $1
          where business_id = $2 and user_id = $3`, [U.normal, BIZ1, U.staff1]),
      /identity is immutable/i,
    );
  });
});

describe('18 · cross-business IDOR', () => {
  it('owner2 cannot see biz1 applications', async () => {
    await expectNoRows(
      act(db, asUser(U.owner2),
        `select * from public.business_applications where business_id = $1`, [BIZ1]),
    );
  });
  it('owner2 cannot see biz1 subscription', async () => {
    await act(db, asService,
      `insert into public.business_subscriptions (business_id, plan_id, status)
       select $1, id, 'active' from public.subscription_plans where code = 'pro'`, [BIZ1]);
    await expectNoRows(
      act(db, asUser(U.owner2),
        `select * from public.business_subscriptions where business_id = $1`, [BIZ1]),
    );
  });
  it('owner2 cannot update biz1 campaigns', async () => {
    const cid = uuid();
    await act(db, asService,
      `insert into public.campaigns (id, business_id, campaign_type, status)
       values ($1, $2, 'boost_event', 'draft')`, [cid, BIZ1]);
    await expectZeroAffected(
      act(db, asUser(U.owner2), `update public.campaigns set budget_zar = 0 where id = $1`, [cid]),
    );
  });
  it('owner1 CAN see biz1 applications (positive control)', async () => {
    const { rows } = await act(db, asUser(U.owner1),
      `select * from public.business_applications where business_id = $1`, [BIZ1]);
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });
});

describe('professional profile: existence grants dashboard, not verification', () => {
  it('artist can self-transition none -> pending', async () => {
    const r = await act(db, asUser(U.artist),
      `update public.artists set verification_status = 'pending' where id = $1`, [ARTIST1]);
    expect(r.affectedRows).toBe(1);
  });
  it('artist CANNOT self-transition pending -> verified', async () => {
    await expectRejected(
      act(db, asUser(U.artist),
        `update public.artists set verification_status = 'verified' where id = $1`, [ARTIST1]),
      /transition not permitted/i,
    );
    await act(db, asService,
      `update public.artists set verification_status = 'none' where id = $1`, [ARTIST1]);
  });
  it('a user cannot create a second artist profile / one for someone else', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.artists (user_id, stage_name) values ($1, 'Fake')`, [U.artist]),
      /row-level security/i,
    );
  });
});

describe('public read surface (positive)', () => {
  it('anon sees published events, not drafts', async () => {
    const { rows: pub } = await act(db, asAnon, `select * from public.events where id = $1`, [EVENT_PUB]);
    expect(pub).toHaveLength(1);
    await expectNoRows(act(db, asAnon, `select * from public.events where id = $1`, [EVENT_DRAFT]));
  });
  it('venue owner sees their own draft event', async () => {
    const { rows } = await act(db, asUser(U.owner1),
      `select * from public.events where id = $1`, [EVENT_DRAFT]);
    expect(rows).toHaveLength(1);
  });
  it('anon sees venues and active posts', async () => {
    const { rows: v } = await act(db, asAnon, `select count(*)::int n from public.venues`);
    expect(v[0].n).toBe(2);
    const { rows: p } = await act(db, asAnon, `select count(*)::int n from public.posts where status='active'`);
    expect(p[0].n).toBeGreaterThanOrEqual(2);
  });
});

describe('authenticated write surface (positive)', () => {
  it('a user can post, like, follow, review as themselves', async () => {
    const pid = uuid();
    const rp = await act(db, asUser(U.normal),
      `insert into public.posts (id, author_id, caption) values ($1,$2,'hi') returning id`, [pid, U.normal]);
    expect(rp.rows).toHaveLength(1);

    const rl = await act(db, asUser(U.normal2),
      `insert into public.likes (post_id, user_id) values ($1,$2) returning post_id`, [pid, U.normal2]);
    expect(rl.rows).toHaveLength(1);

    const rf = await act(db, asUser(U.normal),
      `insert into public.follows (follower_id, target_type, venue_id) values ($1,'venue',$2) returning id`,
      [U.normal, VENUE1]);
    expect(rf.rows).toHaveLength(1);

    const rr = await act(db, asUser(U.normal),
      `insert into public.reviews (venue_id, author_id, rating, body) values ($1,$2,5,'great') returning id`,
      [VENUE1, U.normal]);
    expect(rr.rows).toHaveLength(1);
  });
  it('a user cannot post AS someone else', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.posts (author_id, caption) values ($1,'spoof')`, [U.normal2]),
      /row-level security/i,
    );
  });
  it('a user cannot like AS someone else', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.likes (post_id, user_id) values ($1,$2)`, [POST2, U.normal2]),
      /row-level security/i,
    );
  });
});

describe('follows constrained polymorphism', () => {
  it('rejects a follow row with two targets set', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.follows (follower_id, target_type, venue_id, artist_id)
         values ($1,'venue',$2,$3)`, [U.normal, VENUE1, ARTIST1]),
      /follows_target_chk|check constraint/i,
    );
  });
  it('rejects target_type mismatch', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.follows (follower_id, target_type, artist_id)
         values ($1,'venue',$2)`, [U.normal, ARTIST1]),
      /follows_target_chk|check constraint/i,
    );
  });
});
