#!/usr/bin/env node
/**
 * Phase 1 Step 13 — STORAGE (media) migration (staging only).
 *
 * Downloads every Base44 / Wix CDN media URL still stored in the Supabase
 * `*_path` / `photos[]` / `media_path` / `author_avatar` columns, uploads the
 * bytes to the `media` bucket, and rewrites the column to the bucket-prefixed
 * object path. Verification documents are NOT touched here (deferred to the
 * verification-domain step).
 *
 *   # dry run (classify + plan, no writes)
 *   MIGRATION_TARGET=local SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
 *     node scripts/migration/migrate-storage.mjs
 *
 *   # apply
 *   MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
 *     node scripts/migration/migrate-storage.mjs --apply
 *
 *   # limit to one table / a page size
 *   … migrate-storage.mjs --apply --table venues --limit 100
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path. Never nulls a
 * value. A 404 / external / already-migrated value is left untouched. Idempotent
 * (re-run → every value is a path → skipped).
 */
import { loadConfig } from './lib/config.mjs';
import { adminClient } from './lib/supabase-admin.mjs';
import { SOURCE_SPEC, migrateRow } from './lib/storage.mjs';
import { reconcileStorage } from './lib/reconcile-storage.mjs';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const m = argv[i].match(/^--([^=]+)(?:=(.*))?$/);
    if (!m) continue;
    if (m[2] !== undefined) { out[m[1]] = m[2]; continue; }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { out[m[1]] = next; i += 1; }
    else out[m[1]] = true;
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const apply = Boolean(args.apply);
const onlyTable = typeof args.table === 'string' ? args.table : null;
const pageSize = Number.isFinite(Number(args.limit)) ? Number(args.limit) : 1000;

let cfg;
try {
  cfg = loadConfig({ envFile: args['env-file'], apply: true });
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);

const line = (label, v) => console.log(`  ${String(label).padEnd(26)} : ${v}`);
console.log('── Storage media migration ───────────────────────────────');
line('target', cfg.target);
line('mode', apply ? 'APPLY' : 'dry-run (no writes)');
line('bucket', 'media');

const tally = {};
const bump = (k) => { tally[k] = (tally[k] ?? 0) + 1; };
const notes = [];
let rowsScanned = 0;
let rowsPatched = 0;

for (const spec of SOURCE_SPEC) {
  if (onlyTable && spec.table !== onlyTable) continue;

  const selectCols = ['id', ...spec.cols, ...spec.arrayCols, ...(spec.deletedCol ? [spec.deletedCol] : [])];
  for (let from = 0; ; from += pageSize) {
    let q = admin.from(spec.table).select(selectCols.join(',')).range(from, from + pageSize - 1);
    const { data, error } = await q;
    if (error) { console.error(`\n${spec.table}: ${error.message}`); process.exit(1); }
    if (!data || data.length === 0) break;

    for (const row of data) {
      rowsScanned += 1;
      if (spec.deletedCol && row[spec.deletedCol]) { bump('skip(soft-deleted)'); continue; }

      const { results, patch } = await migrateRow(admin, spec, row, { apply });
      for (const r of results) {
        bump(r.action);
        if (r.note) notes.push(`${spec.table}/${row.id} ${r.col}: ${r.note}`);
      }

      if (Object.keys(patch).length && apply) {
        const { error: uErr } = await admin.from(spec.table).update(patch).eq('id', row.id);
        if (uErr) { notes.push(`${spec.table}/${row.id}: patch failed — ${uErr.message}`); bump('error'); }
        else rowsPatched += 1;
      } else if (Object.keys(patch).length) {
        rowsPatched += 1;
      }
    }
    if (data.length < pageSize) break;
  }
}

console.log('\n── Result ────────────────────────────────────────────────');
line('rows scanned', rowsScanned);
line('rows with a rewrite', rowsPatched);
console.log('  actions:', JSON.stringify(tally));
for (const n of notes.slice(0, 40)) console.log(`    ${n}`);
if (notes.length > 40) console.log(`    … +${notes.length - 40} more`);

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileStorage(admin, { onlyTable });
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  storage reconciles`, JSON.stringify(rec.totals));
for (const [name, v] of Object.entries(rec.discrepancies)) {
  if (Array.isArray(v) && v.length) console.log(`    ${name}:`, JSON.stringify(v.slice(0, 10)));
}

if (!apply) {
  console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  process.exit(0);
}
if (!rec.pass || tally.error) {
  console.error(`\n✗ storage migration FAILED (${tally.error ?? 0} error(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log('\n✓ storage media migration reconciled.');
