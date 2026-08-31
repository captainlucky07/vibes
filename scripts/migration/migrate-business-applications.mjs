#!/usr/bin/env node
/**
 * Phase 1 Step 14B — BUSINESS-APPLICATIONS migration (staging only).
 *
 * Prereqs: Step 5 (users), Step 7 (venues).
 *
 *   # dry run (pre-flight + plan + invariants; no writes)
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=… \
 *   node scripts/migration/migrate-business-applications.mjs --file staging-business-applications.json
 *
 *   # apply
 *   MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
 *   node scripts/migration/migrate-business-applications.mjs --file staging-business-applications.json --apply
 *
 * Export file: a JSON array of Base44 `BusinessApplication` records.
 *
 * The Base44 `BusinessApplication.id` is preserved as `business_applications.id`.
 * The owner's `public.businesses` + `business_owner` membership are get-or-created
 * (an owner who already has a `createVenue`-synthesised business reuses it).
 * Drops the Base44-only write-only fields (D2). `--reviewer-id` overrides the
 * `reviewed_by: 'admin'` → `reviewer_id` mapping; otherwise the first
 * `user_roles` admin is used, else null.
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path. Never nulls or
 * deletes source data. Idempotent.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import { loadVenueIds } from './lib/events.mjs';
import {
  mapBusinessApplicationRow, analyzeBusinessApplications, migrateBusinessApplicationOne,
} from './lib/business-applications.mjs';
import { reconcileBusinessApplications } from './lib/reconcile-business-applications.mjs';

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
  console.error('Usage: migrate-business-applications.mjs --file <business-applications.json> [--apply] [--limit N] [--reviewer-id <uuid>]');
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
const rows = (Array.isArray(raw) ? raw : (raw.businessApplications ?? raw.applications ?? []))
  .slice(0, limit === Infinity ? undefined : limit);

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const authIdIndex = await listAuthIdIndex(admin);
const venueIds = await loadVenueIds(admin);

let adminUserId = typeof args['reviewer-id'] === 'string' ? args['reviewer-id'] : null;
if (!adminUserId) {
  const { data } = await admin.from('user_roles').select('user_id').eq('role', 'admin').limit(1).maybeSingle();
  adminUserId = data?.user_id ?? null;
}

const a = analyzeBusinessApplications(rows, { authIdIndex, venueIds });

const line = (label, v) => console.log(`  ${String(label).padEnd(26)} : ${v}`);
console.log('── Pre-flight (business applications) ────────────────────');
line('target', cfg.target);
line('mode', apply ? 'APPLY' : 'dry-run (no writes)');
line('in export', a.count);
line('mappable', a.mappable);
line('open applications', a.open);
line('unmappable', a.unmappable.length);
line('owner not migrated', a.missingOwner.length);
line('venue not migrated', a.missingVenue.length);
line('ids needing a remap', a.remapped.length);
line('duplicate legacy ids', a.duplicateIds.length);
line('owners w/ >1 open app', a.duplicateOpenOwners.length);
line('reviewer for "admin"', adminUserId ?? '(none — reviewer_id null)');
if (a.unmappable.length) console.log('  ! unmappable:', a.unmappable.slice(0, 20));
if (a.missingOwner.length) console.log('  ! missing owners:', a.missingOwner.slice(0, 20));

if (a.duplicateIds.length && apply) {
  console.error('\nABORT — duplicate legacy application ids in the export.');
  process.exit(1);
}
if (a.mappable === 0) {
  console.error('\nABORT — nothing to do.');
  process.exit(1);
}

const seenOpenBusinesses = new Set();
const results = [];
// newest first so the newest open application wins the one-per-business rule
const plans = rows.map(mapBusinessApplicationRow).filter((m) => m.ok)
  .sort((x, y) => y.createdMs - x.createdMs);
for (const plan of plans) {
  results.push(await migrateBusinessApplicationOne(admin, plan, {
    apply, authIdIndex, venueIds, adminUserId, seenOpenBusinesses,
  }));
}

console.log('\n── Result ────────────────────────────────────────────────');
const tally = results.reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
console.log('  applications:', JSON.stringify(tally));
let errored = 0;
let skipped = 0;
for (const r of results) {
  if (r.action.startsWith('error')) errored += 1;
  if (r.action.startsWith('skipped')) skipped += 1;
  if (r.notes?.length) console.log(`    ${r.legacyId}: ${r.notes.join('; ')}`);
}

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileBusinessApplications(admin, rows);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  business applications reconcile`, JSON.stringify(rec.totals));
for (const [name, v] of Object.entries(rec.discrepancies)) {
  if (Array.isArray(v) && v.length) console.log(`    ${name}:`, JSON.stringify(v.slice(0, 10)));
}

if (skipped) console.log(`\n  ⚠ ${skipped} application(s) skipped — reported above, NOT created.`);

if (!apply) {
  console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  process.exit(0);
}
if (!rec.pass || errored) {
  console.error(`\n✗ business-applications migration FAILED (${errored} error row(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log(`\n✓ business-applications migration reconciled${skipped ? ` — ${skipped} skipped (see warning)` : ''}.`);
