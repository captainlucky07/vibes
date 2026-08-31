#!/usr/bin/env node
/**
 * Phase 1 Step 12 — CHECK-INS + REWARDS migration (staging only).
 *
 * Prereqs: Step 5 (users), Step 7 (venues), Step 8 (events).
 *
 *   # dry run (pre-flight + invariants only)
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-engagement.mjs --file staging-engagement.json
 *
 *   # apply
 *   MIGRATION_TARGET=staging SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-engagement.mjs --file staging-engagement.json --apply
 *
 * Export file: { "checkIns": [...], "rewards": [...] }.
 *
 * CHECK-INS are migrated (historical facts; `coins_awarded` carried as-is, no
 * new ledger row). REWARDS are NOT migrated — Step 5 already migrated the full
 * balance as the opening ledger row; migrating history would double-count.
 * The `rewards` array is used ONLY for the read-only invariant checks
 * (coin_balance == sum(delta) == latest balance_after; opening delta ==
 * sum(base44 deltas)).
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path. Never creates
 * a user / venue / event. An unresolved venue → skipped (NOT NULL + restrict).
 * A daily-reward duplicate → re-inserted with coins_awarded=0. Idempotent.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import { loadVenueIds } from './lib/events.mjs';
import { loadEventIds } from './lib/artists.mjs';
import { mapCheckInRow, analyzeCheckIns, migrateCheckInOne } from './lib/checkins.mjs';
import { reconcileEngagement } from './lib/reconcile-engagement.mjs';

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
  console.error('Usage: migrate-engagement.mjs --file <engagement.json> [--apply] [--env-file .env.migration]');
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
const exp = {
  checkIns: Array.isArray(raw) ? raw : (raw.checkIns ?? raw.check_ins ?? []),
  rewards: Array.isArray(raw) ? [] : (raw.rewards ?? raw.rewardTransactions ?? []),
};

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const authIdIndex = await listAuthIdIndex(admin);
const venueIds = await loadVenueIds(admin);
const eventIds = await loadEventIds(admin);

const ca = analyzeCheckIns(exp.checkIns, { authIdIndex, venueIds, eventIds });

const line = (label, v) => console.log(`  ${label.padEnd(26)} : ${v}`);
console.log('── Pre-flight (check-ins) ────────────────────────────────');
line('target', cfg.target);
line('mode', apply ? 'APPLY' : 'dry-run (no writes)');
line('in export', ca.count);
line('mappable', ca.mappable);
line('reward-bearing', ca.rewardBearing);
line('unmappable', ca.unmappable.length);
line('user not migrated', ca.missingUser.length);
line('venue not migrated', ca.missingVenue.length);
line('event not migrated', ca.missingEvent.length);
line('ids needing a remap', ca.remapped.length);
line('duplicate legacy ids', ca.duplicateIds.length);
if (ca.unmappable.length) console.log('  ! unmappable:', ca.unmappable.slice(0, 20));
if (ca.missingVenue.length) console.log('  ! missing venues:', ca.missingVenue.slice(0, 20));

console.log('\n  rewards: NOT migrated (Step 5 opening balance is authoritative).');
line('  base44 RewardTransaction rows', exp.rewards.length);

if (ca.duplicateIds.length && apply) {
  console.error('\nABORT — duplicate legacy check-in ids in the export.');
  process.exit(1);
}
if (ca.mappable === 0 && exp.rewards.length === 0) {
  console.error('\nABORT — nothing to do.');
  process.exit(1);
}

const results = [];
for (const src of exp.checkIns.map(mapCheckInRow).filter((m) => m.ok)) {
  results.push(await migrateCheckInOne(admin, src, { apply, authIdIndex, venueIds, eventIds }));
}

console.log('\n── Result ────────────────────────────────────────────────');
const tally = results.reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
console.log('  check-ins:', JSON.stringify(tally));
let errored = 0;
let skipped = 0;
for (const r of results) {
  if (r.action.startsWith('error')) errored += 1;
  if (r.action.startsWith('skipped')) skipped += 1;
  if (r.notes?.length) console.log(`    ${r.legacyId}: ${r.notes.join('; ')}`);
}

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileEngagement(admin, exp);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  engagement domains reconcile`);
console.log(`  check-ins: ${rec.checkIns.pass ? 'PASS' : 'FAIL'}`, JSON.stringify(rec.checkIns.totals));
for (const [name, v] of Object.entries(rec.checkIns.discrepancies)) {
  if (Array.isArray(v) && v.length) console.log(`    ${name}:`, JSON.stringify(v.slice(0, 10)));
}
console.log(`  rewards (invariants): ${rec.rewards.pass ? 'PASS' : 'FAIL'}`, JSON.stringify(rec.rewards.totals));
for (const [name, v] of Object.entries(rec.rewards.discrepancies)) {
  if (Array.isArray(v) && v.length) console.log(`    ${name}:`, JSON.stringify(v.slice(0, 10)));
}

if (skipped) {
  console.log(`\n  ⚠ ${skipped} check-in(s) skipped (unresolved FK) — reported above, NOT created.`);
}

if (!apply) {
  console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  process.exit(0);
}
if (!rec.pass || errored) {
  console.error(`\n✗ engagement migration FAILED (${errored} error row(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log(`\n✓ engagement migration reconciled${skipped ? ` — ${skipped} skipped (see warning)` : ''}.`);
