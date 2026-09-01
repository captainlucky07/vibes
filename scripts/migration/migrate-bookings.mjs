#!/usr/bin/env node
/**
 * Phase 1 Step 16 — BOOKINGS migration (staging only).
 *
 * Prereqs: Step 5 (users), Step 7 (venues), Step 8 (events), Step 9 (staff).
 *
 *   # dry run (pre-flight + plan + reconcile; no writes)
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=… \
 *   node scripts/migration/migrate-bookings.mjs --file staging-bookings.json
 *
 *   # apply
 *   MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
 *   node scripts/migration/migrate-bookings.mjs --file staging-bookings.json --apply
 *
 * Export file: a JSON array of Base44 `Booking` records.
 *
 * The Base44 `Booking.id` is preserved as `bookings.id`. `venue_id` must resolve
 * to a migrated venue (NOT NULL + restrict) — an unresolved venue is skipped,
 * never fabricated. `event_id` / `preferred_staff_id` resolve to migrated rows or
 * null. `created_by_id` → `customer_id` (null if unresolved). A missing / colliding
 * `reference` is generated. Never nulls or deletes source data. Idempotent.
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import { loadVenueIds } from './lib/events.mjs';
import { loadEventIds, loadStaffProfileIds } from './lib/artists.mjs';
import { mapBookingRow, analyzeBookings, migrateBookingOne } from './lib/bookings.mjs';
import { reconcileBookings } from './lib/reconcile-bookings.mjs';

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
const limit = Number.isFinite(Number(args.limit)) ? Number(args.limit) : Infinity;

if (!file) {
  console.error('Usage: migrate-bookings.mjs --file <bookings.json> [--apply] [--limit N]');
  process.exit(2);
}

let cfg;
try {
  cfg = loadConfig({ envFile: args['env-file'], apply: true });
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

const raw = JSON.parse(readFileSync(file, 'utf8'));
const rows = (Array.isArray(raw) ? raw : (raw.bookings ?? []))
  .slice(0, limit === Infinity ? undefined : limit);

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const [authIdIndex, venueIds, eventIds, staffIds] = await Promise.all([
  listAuthIdIndex(admin), loadVenueIds(admin), loadEventIds(admin), loadStaffProfileIds(admin),
]);

const a = analyzeBookings(rows, { venueIds, eventIds, staffIds });

const line = (label, v) => console.log(`  ${String(label).padEnd(26)} : ${v}`);
console.log('── Pre-flight (bookings) ─────────────────────────────────');
line('target', cfg.target);
line('mode', apply ? 'APPLY' : 'dry-run (no writes)');
line('in export', a.count);
line('mappable', a.mappable);
line('unmappable', a.unmappable.length);
line('venue not migrated', a.missingVenue.length);
line('event not migrated', a.missingEvent.length);
line('staff not migrated', a.missingStaff.length);
line('ids needing a remap', a.remapped.length);
line('duplicate legacy ids', a.duplicateIds.length);
line('duplicate references', a.duplicateRefs.length);
if (a.unmappable.length) console.log('  ! unmappable:', a.unmappable.slice(0, 20));
if (a.missingVenue.length) console.log('  ! missing venues:', a.missingVenue.slice(0, 20));

if (a.duplicateIds.length && apply) {
  console.error('\nABORT — duplicate legacy booking ids in the export.');
  process.exit(1);
}
if (a.mappable === 0) {
  console.error('\nABORT — nothing to do.');
  process.exit(1);
}

const results = [];
// newest first (stable, matches the other domains' processing order)
const plans = rows.map(mapBookingRow).filter((m) => m.ok).sort((x, y) => y.createdMs - x.createdMs);
for (const plan of plans) {
  results.push(await migrateBookingOne(admin, plan, { apply, venueIds, eventIds, staffIds, authIdIndex }));
}

console.log('\n── Result ────────────────────────────────────────────────');
const tally = results.reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
console.log('  bookings:', JSON.stringify(tally));
let errored = 0;
let skipped = 0;
for (const r of results) {
  if (r.action.startsWith('error')) errored += 1;
  if (r.action.startsWith('skipped')) skipped += 1;
  if (r.notes?.length) console.log(`    ${r.legacyId}: ${r.notes.join('; ')}`);
}

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileBookings(admin, rows);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  bookings reconcile`, JSON.stringify(rec.totals));
for (const [name, v] of Object.entries(rec.discrepancies)) {
  if (Array.isArray(v) && v.length) console.log(`    ${name}:`, JSON.stringify(v.slice(0, 10)));
}

if (skipped) console.log(`\n  ⚠ ${skipped} booking(s) skipped (unresolved venue) — reported above, NOT created.`);

if (!apply) {
  console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  process.exit(0);
}
if (!rec.pass || errored) {
  console.error(`\n✗ bookings migration FAILED (${errored} error row(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log(`\n✓ bookings migration reconciled${skipped ? ` — ${skipped} skipped (see warning)` : ''}.`);
