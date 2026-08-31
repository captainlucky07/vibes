/**
 * Phase 1 Step 14C — verification_requests / verification_documents DB-level RLS
 * proofs (migrations 0012 + 0017 + guard-free, plus the additive 0019
 * `verification_requests.application_id` FK).
 *
 *   verification_requests  : owner (owns_verification_subject) may create ONLY a
 *                            'pending' request; may update only while 'more_info';
 *                            admin does everything; nobody else touches it.
 *   verification_documents : the UPLOADER (or an admin) reads; the uploader
 *                            inserts only against a request whose subject they
 *                            own; the uploader deletes only while 'uploaded';
 *                            there is NO client UPDATE path.
 *   storage (verification) : uid-folder-scoped; private (see also
 *                            storage_domain.test.ts).
 */
import { describe, it, beforeAll, afterEach, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows,
  U, BIZ1, BIZ2, VREQ1, VDOC1,
} from './helpers';

let db: PGlite;

const BIZ2_APP = 'bbbbbbbb-0000-0000-0000-00000000a010';

beforeAll(async () => {
  db = await freshDb();
  // a draft application for BIZ2 so the 0019 application_id FK is exercisable
  await act(db, asService,
    `insert into public.business_applications (id, business_id, status) values ($1, $2, 'draft')`,
    [BIZ2_APP, BIZ2]);
}, 60_000);

afterEach(async () => {
  // reset to the seed baseline: drop everything except VREQ1 / VDOC1, un-mutate those
  await act(db, asService, `delete from public.verification_requests where id <> $1`, [VREQ1]);
  await act(db, asService, `delete from public.verification_documents where id <> $1`, [VDOC1]);
  await act(db, asService,
    `update public.verification_requests set status = 'pending', application_id = null where id = $1`, [VREQ1]);
  await act(db, asService, `update public.verification_documents set status = 'uploaded' where id = $1`, [VDOC1]);
  await act(db, asService, `delete from storage.objects where bucket_id = 'verification'`);
});
afterAll(async () => { await db?.close?.(); });

describe('verification_requests — owner may only open a pending request', () => {
  it('a business owner can create a pending request for their business', async () => {
    const r = await act(db, asUser(U.owner2),
      `insert into public.verification_requests (subject_type, subject_id, status) values ('business', $1, 'pending')`,
      [BIZ2]);
    expect(r.affectedRows).toBe(1);
  });

  it('a non-owner cannot create a request', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.verification_requests (subject_type, subject_id, status) values ('business', $1, 'pending')`,
        [BIZ2]),
      /row-level security/i,
    );
  });

  it('an owner cannot open a non-pending request', async () => {
    await expectRejected(
      act(db, asUser(U.owner2),
        `insert into public.verification_requests (subject_type, subject_id, status) values ('business', $1, 'under_review')`,
        [BIZ2]),
      /row-level security/i,
    );
  });

  it('the subject owner and an admin can read the request; a stranger cannot', async () => {
    const own = await act(db, asUser(U.owner1), `select id from public.verification_requests where id = $1`, [VREQ1]);
    expect(own.rows).toHaveLength(1);
    const adm = await act(db, asUser(U.admin), `select id from public.verification_requests where id = $1`, [VREQ1]);
    expect(adm.rows).toHaveLength(1);
    await expectNoRows(act(db, asUser(U.normal), `select id from public.verification_requests where id = $1`, [VREQ1]));
    // a business_staff member is NOT the subject owner for verification reads either
    await expectNoRows(act(db, asUser(U.owner2), `select id from public.verification_requests where id = $1`, [VREQ1]));
  });

  it('an admin can update any request; an owner only while it is more_info', async () => {
    // pending → the owner cannot touch it
    await expectZeroAffected(
      act(db, asUser(U.owner1), `update public.verification_requests set admin_feedback = 'x' where id = $1`, [VREQ1]),
    );
    // admin moves it to more_info
    const adm = await act(db, asUser(U.admin),
      `update public.verification_requests set status = 'more_info' where id = $1`, [VREQ1]);
    expect(adm.affectedRows).toBe(1);
    // now the owner may edit it, but cannot self-approve
    const own = await act(db, asUser(U.owner1),
      `update public.verification_requests set admin_feedback = 'here you go' where id = $1`, [VREQ1]);
    expect(own.affectedRows).toBe(1);
    await expectRejected(
      act(db, asUser(U.owner1), `update public.verification_requests set status = 'verified' where id = $1`, [VREQ1]),
      /row-level security/i,
    );
  });

  it('an owner cannot delete a request; an admin can', async () => {
    await expectZeroAffected(
      act(db, asUser(U.owner1), `delete from public.verification_requests where id = $1`, [VREQ1]),
    );
    const { rows } = await act(db, asService,
      `insert into public.verification_requests (subject_type, subject_id, status) values ('business', $1, 'pending') returning id`,
      [BIZ2]);
    const adm = await act(db, asUser(U.admin), `delete from public.verification_requests where id = $1`, [rows[0].id]);
    expect(adm.affectedRows).toBe(1);
  });

  it('application_id (0019) must reference a real business application', async () => {
    const ok = await act(db, asUser(U.owner2),
      `insert into public.verification_requests (subject_type, subject_id, status, application_id) values ('business', $1, 'pending', $2)`,
      [BIZ2, BIZ2_APP]);
    expect(ok.affectedRows).toBe(1);
    await act(db, asService, `delete from public.verification_requests where subject_id = $1`, [BIZ2]);
    await expectRejected(
      act(db, asUser(U.owner2),
        `insert into public.verification_requests (subject_type, subject_id, status, application_id) values ('business', $1, 'pending', $2)`,
        [BIZ2, '99999999-9999-4999-8999-999999999999']),
      /foreign key/i,
    );
  });
});

describe('verification_documents — uploader-scoped, never client-updated', () => {
  it('the uploader and an admin can read the document; nobody else can', async () => {
    const up = await act(db, asUser(U.owner1), `select id from public.verification_documents where id = $1`, [VDOC1]);
    expect(up.rows).toHaveLength(1);
    const adm = await act(db, asUser(U.admin), `select id from public.verification_documents where id = $1`, [VDOC1]);
    expect(adm.rows).toHaveLength(1);
    await expectNoRows(act(db, asUser(U.normal), `select id from public.verification_documents where id = $1`, [VDOC1]));
    // staff1 is a member of BIZ1 but did not upload the doc → cannot read it
    await expectNoRows(act(db, asUser(U.staff1), `select id from public.verification_documents where id = $1`, [VDOC1]));
  });

  it('the uploader can insert a document only for a request whose subject they own', async () => {
    const ok = await act(db, asUser(U.owner1),
      `insert into public.verification_documents (request_id, uploaded_by, storage_path, doc_type)
       values ($1, $2, $3, 'proof_of_address')`,
      [VREQ1, U.owner1, `${U.owner1}/doc.pdf`]);
    expect(ok.affectedRows).toBe(1);
  });

  it('a stranger cannot use someone else\'s request, and uploaded_by is forced to self', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into public.verification_documents (request_id, uploaded_by, storage_path, doc_type)
         values ($1, $2, $3, 'other')`,
        [VREQ1, U.normal, `${U.normal}/x.pdf`]),
      /row-level security/i,
    );
    await expectRejected(
      act(db, asUser(U.owner1),
        `insert into public.verification_documents (request_id, uploaded_by, storage_path, doc_type)
         values ($1, $2, $3, 'other')`,
        [VREQ1, U.normal, `${U.normal}/x.pdf`]),
      /row-level security/i,
    );
  });

  it('the uploader can delete an uploaded document but not a reviewed one; an admin can', async () => {
    const { rows } = await act(db, asService,
      `insert into public.verification_documents (request_id, uploaded_by, storage_path, doc_type, status)
       values ($1, $2, $3, 'id_copy', 'uploaded') returning id`,
      [VREQ1, U.owner1, `${U.owner1}/a.pdf`]);
    const del = await act(db, asUser(U.owner1), `delete from public.verification_documents where id = $1`, [rows[0].id]);
    expect(del.affectedRows).toBe(1);

    const reviewed = await act(db, asService,
      `insert into public.verification_documents (request_id, uploaded_by, storage_path, doc_type, status)
       values ($1, $2, $3, 'id_copy', 'reviewed') returning id`,
      [VREQ1, U.owner1, `${U.owner1}/b.pdf`]);
    await expectZeroAffected(
      act(db, asUser(U.owner1), `delete from public.verification_documents where id = $1`, [reviewed.rows[0].id]),
    );
    const adm = await act(db, asUser(U.admin), `delete from public.verification_documents where id = $1`, [reviewed.rows[0].id]);
    expect(adm.affectedRows).toBe(1);
  });

  it('there is no client UPDATE path — not for the uploader, not for an admin', async () => {
    await expectZeroAffected(
      act(db, asUser(U.owner1), `update public.verification_documents set doc_label = 'x' where id = $1`, [VDOC1]),
    );
    await expectZeroAffected(
      act(db, asUser(U.admin), `update public.verification_documents set status = 'reviewed' where id = $1`, [VDOC1]),
    );
  });
});

describe('storage — verification bucket is uid-scoped and private', () => {
  it('a user may write only under their own uid folder', async () => {
    const ok = await act(db, asUser(U.owner1),
      `insert into storage.objects (bucket_id, name, owner) values ('verification', $1, $2)`,
      [`${U.owner1}/scan.pdf`, U.owner1]);
    expect(ok.affectedRows).toBe(1);
    await expectRejected(
      act(db, asUser(U.owner1),
        `insert into storage.objects (bucket_id, name, owner) values ('verification', $1, $2)`,
        [`${U.owner2}/scan.pdf`, U.owner1]),
      /row-level security/i,
    );
  });

  it('a private verification object is invisible to anon and to a non-owner', async () => {
    await act(db, asService,
      `insert into storage.objects (bucket_id, name, owner) values ('verification', $1, $2)`,
      [`${U.owner1}/id.pdf`, U.owner1]);
    await expectNoRows(act(db, asAnon, `select id from storage.objects where bucket_id='verification' and name=$1`, [`${U.owner1}/id.pdf`]));
    await expectNoRows(act(db, asUser(U.normal), `select id from storage.objects where bucket_id='verification' and name=$1`, [`${U.owner1}/id.pdf`]));
    const own = await act(db, asUser(U.owner1), `select id from storage.objects where bucket_id='verification' and name=$1`, [`${U.owner1}/id.pdf`]);
    expect(own.rows).toHaveLength(1);
  });
});
