/**
 * Phase 1 Step 13 — Storage object RLS, DB-level proofs.
 *
 * `storage.objects` policies (migration 0018), exercised against the in-process
 * `storage` shim (`_shim.sql`). The storage HTTP API adds MIME / size / name
 * checks on top; those are proven by the live-stack suite (`test:storage`).
 * Here we prove the policy USING / WITH CHECK logic:
 *
 *   uploads       PUBLIC read; a signed-in user writes ONLY under their own uid
 *                 folder; anon cannot write.
 *   media         PUBLIC read; NO client write policy at all.
 *   verification  PRIVATE: only the owner (uid folder) or an admin may read;
 *                 anon / a stranger see nothing; owner writes their folder only.
 */
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  freshDb, act, asAnon, asUser, asService,
  expectRejected, expectZeroAffected, expectNoRows,
  U,
} from './helpers';

let db: PGlite;
beforeAll(async () => { db = await freshDb(); }, 60_000);
afterAll(async () => { await db?.close?.(); });

const objName = (uid: string, ext = 'png') => `${uid}/${Math.random().toString(36).slice(2)}.${ext}`;

const seedObject = (bucket: string, name: string, owner: string | null) =>
  act(db, asService,
    `insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3) returning id`,
    [bucket, name, owner]);

describe('storage.objects — uploads bucket (public read, owner-scoped write)', () => {
  it('a signed-in user may INSERT under their own uid folder', async () => {
    const r = await act(db, asUser(U.normal),
      `insert into storage.objects (bucket_id, name, owner) values ('uploads', $1, $2) returning id`,
      [objName(U.normal), U.normal]);
    expect(r.rows).toHaveLength(1);
  });

  it('a signed-in user CANNOT INSERT under another user\'s uid folder', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into storage.objects (bucket_id, name, owner) values ('uploads', $1, $2)`,
        [objName(U.normal2), U.normal2]),
      /row-level security/i,
    );
  });

  it('anon CANNOT INSERT into uploads', async () => {
    await expectRejected(
      act(db, asAnon,
        `insert into storage.objects (bucket_id, name) values ('uploads', $1)`,
        [objName('anon')]),
      /row-level security/i,
    );
  });

  it('a path-traversal / unsafe object name is rejected by the WITH CHECK', async () => {
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into storage.objects (bucket_id, name, owner) values ('uploads', $1, $2)`,
        [`${U.normal}/../secrets/x.png`, U.normal]),
      /row-level security/i,
    );
    await expectRejected(
      act(db, asUser(U.normal),
        `insert into storage.objects (bucket_id, name, owner) values ('uploads', $1, $2)`,
        [`${U.normal}/a b.png`, U.normal]), // space -> unsafe charset
      /row-level security/i,
    );
  });

  it('uploads objects are world-readable (anon + other users)', async () => {
    const name = objName(U.normal);
    await seedObject('uploads', name, U.normal);
    const asOther = await act(db, asUser(U.normal2), `select id from storage.objects where bucket_id='uploads' and name=$1`, [name]);
    expect(asOther.rows).toHaveLength(1);
    const anon = await act(db, asAnon, `select id from storage.objects where bucket_id='uploads' and name=$1`, [name]);
    expect(anon.rows).toHaveLength(1);
  });

  it('a user cannot UPDATE or DELETE another user\'s uploads object', async () => {
    const name = objName(U.normal2);
    await seedObject('uploads', name, U.normal2);
    await expectZeroAffected(
      act(db, asUser(U.normal), `update storage.objects set name = $1 where bucket_id='uploads' and name=$2`, [objName(U.normal), name]),
    );
    await expectZeroAffected(
      act(db, asUser(U.normal), `delete from storage.objects where bucket_id='uploads' and name=$1`, [name]),
    );
  });

  it('a user CAN delete their own uploads object; an admin can delete anyone\'s', async () => {
    const mine = objName(U.normal);
    await seedObject('uploads', mine, U.normal);
    const own = await act(db, asUser(U.normal), `delete from storage.objects where bucket_id='uploads' and name=$1`, [mine]);
    expect(own.affectedRows).toBe(1);

    const other = objName(U.normal2);
    await seedObject('uploads', other, U.normal2);
    const adm = await act(db, asUser(U.admin), `delete from storage.objects where bucket_id='uploads' and name=$1`, [other]);
    expect(adm.affectedRows).toBe(1);
  });
});

describe('storage.objects — media bucket (migration output; no client write)', () => {
  it('media objects are world-readable', async () => {
    const name = `venues/${U.owner1}/x.jpg`;
    await seedObject('media', name, null);
    const anon = await act(db, asAnon, `select id from storage.objects where bucket_id='media' and name=$1`, [name]);
    expect(anon.rows).toHaveLength(1);
  });

  it('no authenticated user (not even an admin) can INSERT into media — service role only', async () => {
    await expectRejected(
      act(db, asUser(U.owner1),
        `insert into storage.objects (bucket_id, name, owner) values ('media', $1, $2)`,
        [`venues/${U.owner1}/y.jpg`, U.owner1]),
      /row-level security/i,
    );
    await expectRejected(
      act(db, asUser(U.admin),
        `insert into storage.objects (bucket_id, name, owner) values ('media', $1, $2)`,
        [`venues/x/z.jpg`, U.admin]),
      /row-level security/i,
    );
    // the service role CAN (the storage migration path)
    const svc = await act(db, asService,
      `insert into storage.objects (bucket_id, name, owner) values ('media', $1, null) returning id`,
      [`venues/x/svc.jpg`]);
    expect(svc.rows).toHaveLength(1);
  });
});

describe('storage.objects — verification bucket (private)', () => {
  it('the owner may INSERT under their own uid folder; a stranger cannot', async () => {
    const r = await act(db, asUser(U.owner1),
      `insert into storage.objects (bucket_id, name, owner) values ('verification', $1, $2) returning id`,
      [objName(U.owner1, 'pdf'), U.owner1]);
    expect(r.rows).toHaveLength(1);

    await expectRejected(
      act(db, asUser(U.normal),
        `insert into storage.objects (bucket_id, name, owner) values ('verification', $1, $2)`,
        [objName(U.owner1, 'pdf'), U.owner1]),
      /row-level security/i,
    );
  });

  it('a private object is invisible to anon and to a non-owner; the owner + an admin can read it', async () => {
    const name = objName(U.owner1, 'pdf');
    await seedObject('verification', name, U.owner1);

    await expectNoRows(act(db, asAnon, `select id from storage.objects where bucket_id='verification' and name=$1`, [name]));
    await expectNoRows(act(db, asUser(U.normal), `select id from storage.objects where bucket_id='verification' and name=$1`, [name]));

    const owner = await act(db, asUser(U.owner1), `select id from storage.objects where bucket_id='verification' and name=$1`, [name]);
    expect(owner.rows).toHaveLength(1);
    const admin = await act(db, asUser(U.admin), `select id from storage.objects where bucket_id='verification' and name=$1`, [name]);
    expect(admin.rows).toHaveLength(1);
  });

  it('a non-owner cannot delete a private object; the owner + an admin can', async () => {
    const name = objName(U.owner1, 'pdf');
    await seedObject('verification', name, U.owner1);
    await expectZeroAffected(
      act(db, asUser(U.normal), `delete from storage.objects where bucket_id='verification' and name=$1`, [name]),
    );
    const own = await act(db, asUser(U.owner1), `delete from storage.objects where bucket_id='verification' and name=$1`, [name]);
    expect(own.affectedRows).toBe(1);

    const name2 = objName(U.owner1, 'pdf');
    await seedObject('verification', name2, U.owner1);
    const adm = await act(db, asUser(U.admin), `delete from storage.objects where bucket_id='verification' and name=$1`, [name2]);
    expect(adm.affectedRows).toBe(1);
  });

  it('there is no verification UPDATE policy (documents are immutable) → 0 rows', async () => {
    const name = objName(U.owner1, 'pdf');
    await seedObject('verification', name, U.owner1);
    await expectZeroAffected(
      act(db, asUser(U.owner1), `update storage.objects set name=$1 where bucket_id='verification' and name=$2`, [objName(U.owner1, 'pdf'), name]),
    );
  });
});

describe('storage buckets', () => {
  it('the three Step 13 buckets exist with the right visibility', async () => {
    const r = await act(db, asService, `select id, public from storage.buckets order by id`);
    const m = Object.fromEntries(r.rows.map((x: { id: string; public: boolean }) => [x.id, x.public]));
    expect(m).toMatchObject({ uploads: true, media: true, verification: false });
  });
});
