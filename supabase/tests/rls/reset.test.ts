import { describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Docker-free stand-in for `supabase db reset`: apply every migration in order,
// then the REAL catalog seed (supabase/seed.sql, not the test fixtures), against
// an in-process Postgres. Proves the set applies clean from scratch and the seed
// loads — and that the seed is idempotent (reset can be re-run).

const HERE = dirname(fileURLToPath(import.meta.url));
const SUPABASE = join(HERE, '..', '..');
const MIGRATIONS = join(SUPABASE, 'migrations');

async function applyAll(db: PGlite) {
  await db.exec(readFileSync(join(HERE, '_shim.sql'), 'utf8')); // auth schema + API roles (real Supabase already has these)
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
    } catch (e: any) {
      throw new Error(`migration ${f} failed: ${e?.message ?? e}`);
    }
  }
  return files;
}

describe('supabase db reset (Docker-free equivalent)', () => {
  it('applies 0001..NNNN in order with no errors', async () => {
    const db = new PGlite();
    const files = await applyAll(db);
    expect(files[0]).toBe('0001_extensions.sql');
    expect(files).toEqual([...files].sort()); // lexical == numeric here
    await db.close();
  });

  it('loads the real catalog seed and it is idempotent', async () => {
    const db = new PGlite();
    await applyAll(db);
    const seed = readFileSync(join(SUPABASE, 'seed.sql'), 'utf8');

    await db.exec(seed);
    await db.exec(seed); // reset can run twice — upserts must not throw

    const plans = await db.query<{ n: number }>(`select count(*)::int n from public.subscription_plans`);
    const prods = await db.query<{ n: number }>(`select count(*)::int n from public.promotion_products`);
    expect(plans.rows[0].n).toBe(3);
    expect(prods.rows[0].n).toBe(3);

    const codes = await db.query<{ code: string }>(
      `select code from public.subscription_plans order by sort_order`,
    );
    expect(codes.rows.map((r) => r.code)).toEqual(['free', 'pro', 'premium']);
    await db.close();
  });

  it('every public table has RLS enabled after reset', async () => {
    const db = new PGlite();
    await applyAll(db);
    const { rows } = await db.query<{ tablename: string }>(
      `select c.relname tablename
         from pg_class c
        where c.relnamespace = 'public'::regnamespace
          and c.relkind = 'r'
          and c.relrowsecurity = false`,
    );
    expect(rows.map((r) => r.tablename)).toEqual([]);
    await db.close();
  });

  it('all four helper functions and the guard triggers exist', async () => {
    const db = new PGlite();
    await applyAll(db);
    const fns = await db.query<{ proname: string }>(
      `select proname from pg_proc
        where pronamespace = 'public'::regnamespace
          and proname in ('is_admin','is_moderator','business_member_of','owns_venue','is_privileged_writer')
        order by proname`,
    );
    expect(fns.rows.map((r) => r.proname)).toEqual([
      'business_member_of', 'is_admin', 'is_moderator', 'is_privileged_writer', 'owns_venue',
    ]);
    const trg = await db.query<{ n: number }>(
      `select count(*)::int n from pg_trigger where tgname like '%guard%' and not tgisinternal`,
    );
    expect(trg.rows[0].n).toBeGreaterThanOrEqual(8);
    await db.close();
  });
});
