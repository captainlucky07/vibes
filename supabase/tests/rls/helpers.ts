import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const MIGRATIONS = join(ROOT, 'supabase', 'migrations');

export type Role = 'anon' | 'authenticated' | 'service_role';

// Fixed fixture ids (mirror _seed.sql). All 32 hex digits — the letter prefix
// just makes each entity kind recognisable in test output.
export const U = {
  admin:    '00000000-0000-0000-0000-000000000001',
  mod:      '00000000-0000-0000-0000-000000000002',
  owner1:   '00000000-0000-0000-0000-000000000003',
  staff1:   '00000000-0000-0000-0000-000000000004',
  owner2:   '00000000-0000-0000-0000-000000000005',
  artist:   '00000000-0000-0000-0000-000000000006',
  promoter: '00000000-0000-0000-0000-000000000007',
  staffPro: '00000000-0000-0000-0000-000000000008',
  normal:   '00000000-0000-0000-0000-000000000009',
  normal2:  '00000000-0000-0000-0000-000000000010',
};
export const BIZ1 = 'bbbbbbbb-0000-0000-0000-000000000001';
export const BIZ2 = 'bbbbbbbb-0000-0000-0000-000000000002';
export const VENUE1 = 'cccccccc-0000-0000-0000-000000000001';
export const VENUE2 = 'cccccccc-0000-0000-0000-000000000002';
export const EVENT_PUB = 'eeeeeeee-0000-0000-0000-000000000001';
export const EVENT_DRAFT = 'eeeeeeee-0000-0000-0000-000000000002';
export const ARTIST1 = 'aaaaaaaa-0000-0000-0000-000000000001';
export const POST1 = 'dddddddd-0000-0000-0000-000000000001'; // normal
export const POST2 = 'dddddddd-0000-0000-0000-000000000002'; // normal2
export const VREQ1 = 'ffffffff-0000-0000-0000-000000000001';
export const VDOC1 = 'ffffffff-0000-0000-0000-000000000002';
export const STAFF1_MEMBERSHIP_BIZ = BIZ1;

export async function freshDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(readFileSync(join(HERE, '_shim.sql'), 'utf8'));
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    await db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }
  await db.exec(readFileSync(join(HERE, '_seed.sql'), 'utf8'));
  return db;
}

// Run one statement as `role`, optionally with a JWT `sub` (the user id).
export async function act(
  db: PGlite,
  who: { role: Role; sub?: string | null },
  sql: string,
  params: any[] = [],
): Promise<{ rows: any[]; affectedRows: number }> {
  return db.transaction(async (tx) => {
    const claims = who.sub
      ? JSON.stringify({ sub: who.sub, role: who.role })
      : JSON.stringify({ role: 'anon' });
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
    await tx.query(`set local role ${who.role}`);
    const res: any = await tx.query(sql, params);
    return { rows: res.rows ?? [], affectedRows: res.affectedRows ?? 0 };
  });
}

export const asAnon = { role: 'anon' as Role };
export const asUser = (sub: string) => ({ role: 'authenticated' as Role, sub });
export const asService = { role: 'service_role' as Role, sub: null };

// A write the DB should REJECT outright (RLS INSERT with no policy, or a guard
// trigger raising). Passes if the promise rejects.
export async function expectRejected(p: Promise<any>, match?: RegExp): Promise<string> {
  try {
    await p;
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    if (match && !match.test(msg)) {
      throw new Error(`rejected, but message did not match ${match}: ${msg}`);
    }
    return msg;
  }
  throw new Error('expected the operation to be rejected, but it succeeded');
}

// An UPDATE/DELETE the RLS USING clause hides -> 0 rows affected, no error.
export async function expectZeroAffected(p: Promise<{ affectedRows: number }>) {
  const r = await p;
  if (r.affectedRows !== 0) {
    throw new Error(`expected 0 rows affected, got ${r.affectedRows}`);
  }
}

// A SELECT that RLS filters to nothing.
export async function expectNoRows(p: Promise<{ rows: any[] }>) {
  const r = await p;
  if (r.rows.length !== 0) {
    throw new Error(`expected 0 rows, got ${r.rows.length}`);
  }
}
