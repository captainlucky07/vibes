#!/usr/bin/env node
/**
 * Phase 1 Step 7 — VENUES-domain migration (staging only).
 *
 * Prereq: Step 5 (`migrate-users.mjs --apply`) has migrated the venue owners
 * into `auth.users`. This step lands `public.venues` (+ the minimal synthesized
 * `businesses` / `business_members` a venue needs), then reconciles.
 *
 *   # dry run (default — writes nothing):
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-venues.mjs --file staging-venues.json
 *
 *   # apply:
 *   MIGRATION_TARGET=staging SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-venues.mjs --file staging-venues.json --apply
 *
 * Safety:
 *   - MIGRATION_TARGET must be `local` or `staging`. No production path.
 *   - Never creates an auth user. An unresolved owner → skipped + reported.
 *   - Idempotent: a re-run computes an empty change set and writes nothing.
 *   - Aborts before writing on duplicate venue ids.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import { mapVenueRow, analyzeVenues, migrateVenueOne } from './lib/venues.mjs';
import { reconcileVenues } from './lib/reconcile-venues.mjs';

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
const file = args.file;

if (!file) {
  console.error('Usage: migrate-venues.mjs --file <venues.json> [--apply] [--env-file .env.migration]');
  process.exit(2);
}

let cfg;
try {
  cfg = loadConfig({ envFile: args['env-file'], apply: true });
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

const venues = JSON.parse(readFileSync(file, 'utf8'));
if (!Array.isArray(venues)) {
  console.error('Export file must be a JSON array of Base44 venues.');
  process.exit(2);
}

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const authIdIndex = await listAuthIdIndex(admin);
const analysis = analyzeVenues(venues, authIdIndex);

console.log('── Pre-flight (venues) ───────────────────────────────────');
console.log(`  target                     : ${cfg.target}`);
console.log(`  mode                       : ${apply ? 'APPLY' : 'dry-run (no writes)'}`);
console.log(`  Base44 venues in export    : ${analysis.base44VenueCount}`);
console.log(`  mappable venues            : ${analysis.mappableVenueCount}`);
console.log(`  unmappable                 : ${analysis.unmappable.length}`);
console.log(`  owners not yet migrated    : ${analysis.missingOwner.length}`);
console.log(`  ids needing a remap        : ${analysis.remapped.length}`);
console.log(`  duplicate venue ids        : ${analysis.duplicateIds.length}`);
if (analysis.unmappable.length) console.log('  ! unmappable:', analysis.unmappable.slice(0, 20));
if (analysis.missingOwner.length) console.log('  ! missing owners:', analysis.missingOwner.slice(0, 20));
if (analysis.duplicateIds.length) console.log('  ! duplicate ids:', analysis.duplicateIds);

if (analysis.duplicateIds.length && apply) {
  console.error('\nABORT — duplicate venue ids in the export.');
  process.exit(1);
}
if (analysis.mappableVenueCount === 0) {
  console.error('\nABORT — nothing mappable.');
  process.exit(1);
}

const businessByOwner = new Map();
const results = [];
for (const src of venues) {
  const plan = mapVenueRow(src);
  if (!plan.ok) continue;
  results.push(await migrateVenueOne(admin, plan, { apply, authIdIndex, businessByOwner }));
}

const tally = results.reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
console.log('\n── Result ────────────────────────────────────────────────');
for (const [k, v] of Object.entries(tally)) console.log(`  ${k.padEnd(28)} : ${v}`);
console.log(`  distinct owner businesses   : ${businessByOwner.size}`);

const changedRows = results.filter((r) => r.changed.length && r.action.includes('updat'));
if (changedRows.length) {
  console.log('\n  field changes:');
  for (const r of changedRows.slice(0, 50)) console.log(`   ${r.legacyId}: ${r.changed.join(', ')}`);
}
const withNotes = results.filter((r) => r.notes.length);
if (withNotes.length) {
  console.log('\n  notes:');
  for (const r of withNotes.slice(0, 50)) console.log(`   ${r.legacyId}: ${r.notes.join('; ')}`);
}
const errors = results.filter((r) => r.action.startsWith('error') || r.action.startsWith('skipped'));

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileVenues(admin, venues);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  venues reconcile`);
console.log('  totals    :', JSON.stringify(rec.totals, null, 2));
console.log('  discrepancies:', JSON.stringify(rec.discrepancies, null, 2));

if (!apply) {
  // reconcile always "fails" pre-apply (nothing written yet) — that's expected;
  // the value of the dry-run is the pre-flight + the plan above.
  console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  process.exit(0);
}
if (!rec.pass) {
  console.error(`\n✗ reconcile FAILED (${errors.length} skipped/error rows).`);
  process.exit(1);
}
console.log(`\n✓ venues migration reconciled${errors.length ? ` (${errors.length} skipped — see notes)` : ''}.`);
