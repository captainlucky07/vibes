#!/usr/bin/env node
/**
 * Phase 1 Step 8 — EVENTS-domain migration (staging only).
 *
 * Prereq: Step 7 has migrated the venues these events belong to (and Step 5 the
 * promoters). Migrates the Base44 venue `Event` into `public.events`, then
 * reconciles. Does NOT migrate `event_artists` or `CommunityEvent`.
 *
 *   # dry run (pre-flight only)
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-events.mjs --file staging-events.json
 *
 *   # apply
 *   MIGRATION_TARGET=staging SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-events.mjs --file staging-events.json --apply
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path. Never creates a
 * venue or an auth user. An event whose venue did not migrate → skipped +
 * reported. Idempotent. Aborts before writing on duplicate ids.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import { mapEventRow, analyzeEvents, migrateEventOne, loadVenueIds } from './lib/events.mjs';
import { reconcileEvents } from './lib/reconcile-events.mjs';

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
  console.error('Usage: migrate-events.mjs --file <events.json> [--apply] [--env-file .env.migration]');
  process.exit(2);
}

let cfg;
try {
  cfg = loadConfig({ envFile: args['env-file'], apply: true });
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

const events = JSON.parse(readFileSync(file, 'utf8'));
if (!Array.isArray(events)) {
  console.error('Export file must be a JSON array of Base44 events.');
  process.exit(2);
}

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const venueIds = await loadVenueIds(admin);
const authIdIndex = await listAuthIdIndex(admin);
const analysis = analyzeEvents(events, { venueIds, authIdIndex });

console.log('── Pre-flight (events) ───────────────────────────────────');
console.log(`  target                     : ${cfg.target}`);
console.log(`  mode                       : ${apply ? 'APPLY' : 'dry-run (no writes)'}`);
console.log(`  Base44 events in export    : ${analysis.base44EventCount}`);
console.log(`  mappable events            : ${analysis.mappableEventCount}`);
console.log(`  unmappable                 : ${analysis.unmappable.length}`);
console.log(`  venue not migrated         : ${analysis.missingVenue.length}`);
console.log(`  ids needing a remap        : ${analysis.remapped.length}`);
console.log(`  duplicate event ids        : ${analysis.duplicateIds.length}`);
console.log(`  migrated venues available  : ${venueIds.size}`);
if (analysis.unmappable.length) console.log('  ! unmappable:', analysis.unmappable.slice(0, 20));
if (analysis.missingVenue.length) console.log('  ! missing venues:', analysis.missingVenue.slice(0, 20));
if (analysis.duplicateIds.length) console.log('  ! duplicate ids:', analysis.duplicateIds);

if (analysis.duplicateIds.length && apply) {
  console.error('\nABORT — duplicate event ids in the export.');
  process.exit(1);
}
if (analysis.mappableEventCount === 0) {
  console.error('\nABORT — nothing mappable.');
  process.exit(1);
}

const results = [];
for (const src of events) {
  const plan = mapEventRow(src);
  if (!plan.ok) continue;
  results.push(await migrateEventOne(admin, plan, { apply, venueIds, authIdIndex }));
}

const tally = results.reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
console.log('\n── Result ────────────────────────────────────────────────');
for (const [k, v] of Object.entries(tally)) console.log(`  ${k.padEnd(28)} : ${v}`);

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
const errored = results.filter((r) => r.action.startsWith('error'));
const skipped = results.filter((r) => r.action.startsWith('skipped'));

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileEvents(admin, events);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  events reconcile  (created events match exactly)`);
console.log('  totals    :', JSON.stringify(rec.totals, null, 2));
console.log('  discrepancies:', JSON.stringify(rec.discrepancies, null, 2));

if (skipped.length || analysis.unmappable.length) {
  console.log(`\n  ⚠ ${skipped.length} event(s) skipped (venue not migrated) + ` +
    `${analysis.unmappable.length} unmappable — reported above, NOT created. ` +
    `Migrate the missing venues (Step 7) and re-run to pick them up.`);
}

if (!apply) {
  console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  process.exit(0);
}
if (!rec.pass || errored.length) {
  console.error(`\n✗ events migration FAILED (${errored.length} error row(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log(`\n✓ events migration reconciled${skipped.length ? ` — ${skipped.length} skipped (see warning)` : ''}.`);
