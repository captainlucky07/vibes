#!/usr/bin/env node
/**
 * Phase 1 Step 18 — PROMOTIONS migration (staging only).
 *
 * Prereqs: Step 5 (users), Step 7 (venues) / Step 14B (business applications),
 * Step 8 (events).
 *
 *   # dry run (pre-flight + plan + reconcile; no writes)
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=… \
 *   node scripts/migration/migrate-promotions.mjs --file staging-promotions.json
 *
 *   # apply
 *   MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
 *   node scripts/migration/migrate-promotions.mjs --file staging-promotions.json --apply
 *
 * Export file: { "products": [...PromotionProduct], "campaigns": [...Campaign] }.
 *
 * Products upsert on `code`. Campaigns resolve `business_user_id → business_id`
 * (the owner's `business_owner` business) and `product_code → product_id`; an
 * unresolved user / business is SKIPPED and reported, never fabricated. The
 * legacy `Promotion` entity is NOT migrated (deferred to Phase 2 — the provider
 * `listPromotions` returns `[]`). Idempotent.
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import { loadVenueIds } from './lib/events.mjs';
import { loadEventIds } from './lib/artists.mjs';
import {
  mapProductRow, mapCampaignRow, analyzePromotions,
  migrateProductOne, migrateCampaignOne, loadProductIdByCode,
} from './lib/promotions.mjs';
import { reconcilePromotions } from './lib/reconcile-promotions.mjs';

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
  console.error('Usage: migrate-promotions.mjs --file <promotions.json> [--apply] [--limit N]');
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
  products: Array.isArray(raw) ? [] : (raw.products ?? raw.promotionProducts ?? []),
  campaigns: (Array.isArray(raw) ? raw : (raw.campaigns ?? []))
    .slice(0, limit === Infinity ? undefined : limit),
};

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const [authIdIndex, venueIds, eventIds] = await Promise.all([
  listAuthIdIndex(admin), loadVenueIds(admin), loadEventIds(admin),
]);

const a = analyzePromotions(exp, { authIdIndex, venueIds, eventIds });

const line = (label, v) => console.log(`  ${String(label).padEnd(26)} : ${v}`);
console.log('── Pre-flight (promotions) ───────────────────────────────');
line('target', cfg.target);
line('mode', apply ? 'APPLY' : 'dry-run (no writes)');
line('products in export', a.products.count);
line('products mappable', a.products.mappable);
line('products unmappable', a.products.unmappable.length);
line('campaigns in export', a.campaigns.count);
line('campaigns mappable', a.campaigns.mappable);
line('campaigns unmappable', a.campaigns.unmappable.length);
line('business_user not migrated', a.campaigns.missingUser.length);
line('venue not migrated', a.campaigns.missingVenue.length);
line('event not migrated', a.campaigns.missingEvent.length);
line('unknown product_code', a.campaigns.unknownProductCode.length);
line('duplicate legacy campaign ids', a.campaigns.duplicateIds.length);
if (a.products.unmappable.length) console.log('  ! products unmappable:', a.products.unmappable.slice(0, 20));
if (a.campaigns.unmappable.length) console.log('  ! campaigns unmappable:', a.campaigns.unmappable.slice(0, 20));

if (a.campaigns.duplicateIds.length && apply) {
  console.error('\nABORT — duplicate legacy campaign ids in the export.');
  process.exit(1);
}
if (a.products.mappable === 0 && a.campaigns.mappable === 0) {
  console.error('\nABORT — nothing to do.');
  process.exit(1);
}

const results = [];

// 1. products first (campaigns resolve product_id by code against the migrated catalog)
for (const p of exp.products.map(mapProductRow).filter((m) => m.ok)) {
  results.push(await migrateProductOne(admin, p, { apply }));
}

// 2. campaigns — newest first (stable order)
const productIdByCode = await loadProductIdByCode(admin);
const campPlans = exp.campaigns.map(mapCampaignRow).filter((m) => m.ok).sort((x, y) => y.createdMs - x.createdMs);
for (const plan of campPlans) {
  results.push(await migrateCampaignOne(admin, plan, { apply, authIdIndex, venueIds, eventIds, productIdByCode }));
}

console.log('\n── Result ────────────────────────────────────────────────');
const tally = (kind) => results.filter((r) => r.kind === kind)
  .reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
console.log('  products: ', JSON.stringify(tally('promotion_product')));
console.log('  campaigns:', JSON.stringify(tally('campaign')));
let errored = 0;
let skipped = 0;
for (const r of results) {
  if (r.action.startsWith('error')) errored += 1;
  if (r.action.startsWith('skipped')) skipped += 1;
  if (r.notes?.length) console.log(`    ${r.legacyId ?? r.code}: ${r.notes.join('; ')}`);
}

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcilePromotions(admin, exp);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  promotions reconcile`);
console.log(`  products: ${rec.products.pass ? 'PASS' : 'FAIL'}`, JSON.stringify(rec.products.totals));
console.log(`  campaigns: ${rec.campaigns.pass ? 'PASS' : 'FAIL'}`, JSON.stringify(rec.campaigns.totals));
for (const sect of [rec.products, rec.campaigns]) {
  for (const [name, v] of Object.entries(sect.discrepancies)) {
    if (Array.isArray(v) && v.length) console.log(`    ${name}:`, JSON.stringify(v.slice(0, 10)));
  }
}

if (skipped) console.log(`\n  ⚠ ${skipped} campaign(s) skipped — reported above, NOT created.`);

if (!apply) {
  console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  process.exit(0);
}
if (!rec.pass || errored) {
  console.error(`\n✗ promotions migration FAILED (${errored} error row(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log(`\n✓ promotions migration reconciled${skipped ? ` — ${skipped} skipped (see warning)` : ''}.`);
