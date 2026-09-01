#!/usr/bin/env node
/**
 * Phase 1 Step 17 — SUBSCRIPTIONS migration (staging only).
 *
 * Prereqs: Step 5 (users), Step 7 (venues) / Step 14B (business applications).
 *
 *   # dry run (pre-flight + plan + reconcile; no writes)
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=… \
 *   node scripts/migration/migrate-subscriptions.mjs --file staging-subscriptions.json
 *
 *   # apply
 *   MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
 *   node scripts/migration/migrate-subscriptions.mjs --file staging-subscriptions.json --apply
 *
 * Export file: { "plans": [...SubscriptionPlan], "subscriptions": [...BusinessSubscription] }.
 *
 * Plans upsert on `code`. Subscriptions resolve `business_user_id` → the owner's
 * `business_owner` business, and `plan_code` → the migrated catalog row; an
 * unresolved user / business / plan is SKIPPED and reported, never fabricated.
 * One subscription per business (newest wins). Idempotent.
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import {
  mapPlanRow, mapBusinessSubscriptionRow, analyzeSubscriptions,
  migratePlanOne, migrateBusinessSubscriptionOne, loadPlanIdByCode,
} from './lib/subscriptions.mjs';
import { reconcileSubscriptions } from './lib/reconcile-subscriptions.mjs';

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
  console.error('Usage: migrate-subscriptions.mjs --file <subscriptions.json> [--apply] [--limit N]');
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
  plans: Array.isArray(raw) ? [] : (raw.plans ?? raw.subscriptionPlans ?? []),
  subscriptions: (Array.isArray(raw) ? raw : (raw.subscriptions ?? raw.businessSubscriptions ?? []))
    .slice(0, limit === Infinity ? undefined : limit),
};

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const authIdIndex = await listAuthIdIndex(admin);

const a = analyzeSubscriptions(exp, { authIdIndex });

const line = (label, v) => console.log(`  ${String(label).padEnd(26)} : ${v}`);
console.log('── Pre-flight (subscriptions) ────────────────────────────');
line('target', cfg.target);
line('mode', apply ? 'APPLY' : 'dry-run (no writes)');
line('plans in export', a.plans.count);
line('plans mappable', a.plans.mappable);
line('plans unmappable', a.plans.unmappable.length);
line('subs in export', a.subscriptions.count);
line('subs mappable', a.subscriptions.mappable);
line('subs unmappable', a.subscriptions.unmappable.length);
line('business_user not migrated', a.subscriptions.missingUser.length);
line('subs w/ unknown plan_code', a.subscriptions.unknownPlanCode.length);
line('duplicate legacy sub ids', a.subscriptions.duplicateIds.length);
if (a.plans.unmappable.length) console.log('  ! plans unmappable:', a.plans.unmappable.slice(0, 20));
if (a.subscriptions.unmappable.length) console.log('  ! subs unmappable:', a.subscriptions.unmappable.slice(0, 20));

if (a.subscriptions.duplicateIds.length && apply) {
  console.error('\nABORT — duplicate legacy subscription ids in the export.');
  process.exit(1);
}
if (a.plans.mappable === 0 && a.subscriptions.mappable === 0) {
  console.error('\nABORT — nothing to do.');
  process.exit(1);
}

const results = [];

// 1. plans first (subscriptions resolve plan_id by code against the migrated catalog)
for (const p of exp.plans.map(mapPlanRow).filter((m) => m.ok)) {
  results.push(await migratePlanOne(admin, p, { apply }));
}

// 2. business subscriptions — newest first (one per business)
const planIdByCode = await loadPlanIdByCode(admin);
const seenBusinesses = new Set();
const subPlans = exp.subscriptions.map(mapBusinessSubscriptionRow).filter((m) => m.ok)
  .sort((x, y) => y.createdMs - x.createdMs);
for (const plan of subPlans) {
  results.push(await migrateBusinessSubscriptionOne(admin, plan, { apply, authIdIndex, planIdByCode, seenBusinesses }));
}

console.log('\n── Result ────────────────────────────────────────────────');
const tally = (kind) => results.filter((r) => r.kind === kind)
  .reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
console.log('  plans:        ', JSON.stringify(tally('subscription_plan')));
console.log('  subscriptions:', JSON.stringify(tally('business_subscription')));
let errored = 0;
let skipped = 0;
for (const r of results) {
  if (r.action.startsWith('error')) errored += 1;
  if (r.action.startsWith('skipped')) skipped += 1;
  if (r.notes?.length) console.log(`    ${r.legacyId ?? r.code}: ${r.notes.join('; ')}`);
}

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileSubscriptions(admin, exp);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  subscriptions reconcile`);
console.log(`  plans: ${rec.plans.pass ? 'PASS' : 'FAIL'}`, JSON.stringify(rec.plans.totals));
console.log(`  subscriptions: ${rec.subscriptions.pass ? 'PASS' : 'FAIL'}`, JSON.stringify(rec.subscriptions.totals));
for (const sect of [rec.plans, rec.subscriptions]) {
  for (const [name, v] of Object.entries(sect.discrepancies)) {
    if (Array.isArray(v) && v.length) console.log(`    ${name}:`, JSON.stringify(v.slice(0, 10)));
  }
}

if (skipped) console.log(`\n  ⚠ ${skipped} subscription(s) skipped — reported above, NOT created.`);

if (!apply) {
  console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  process.exit(0);
}
if (!rec.pass || errored) {
  console.error(`\n✗ subscriptions migration FAILED (${errored} error row(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log(`\n✓ subscriptions migration reconciled${skipped ? ` — ${skipped} skipped (see warning)` : ''}.`);
