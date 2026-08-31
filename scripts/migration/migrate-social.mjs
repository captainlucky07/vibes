#!/usr/bin/env node
/**
 * Phase 1 Step 10 — FOLLOWS + REVIEWS migration (staging only).
 *
 * Prereqs: Step 5 (users), Step 7 (venues), Step 8 (events), Step 9 (artists).
 *
 *   # dry run (pre-flight only)
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-social.mjs --file staging-social.json
 *
 *   # apply
 *   MIGRATION_TARGET=staging SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-social.mjs --file staging-social.json --apply
 *
 * The export file is a JSON object: { "follows": [...], "reviews": [...] }.
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path. Never creates
 * a user / venue / artist / event to satisfy an FK. Unresolved FK → skipped +
 * reported. Duplicates (unique follow / one-review-per-author) → newest kept,
 * rest skipped + reported. Idempotent. Aborts before writing on duplicate ids.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import { loadVenueIds } from './lib/events.mjs';
import { loadEventIds, loadArtistIds } from './lib/artists.mjs';
import {
  mapFollowRow, analyzeFollows, migrateFollowOne, newestFirst as followsNewestFirst,
} from './lib/follows.mjs';
import {
  mapReviewRow, analyzeReviews, migrateReviewOne, newestFirst as reviewsNewestFirst,
} from './lib/reviews.mjs';
import { reconcileSocial } from './lib/reconcile-social.mjs';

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
  console.error('Usage: migrate-social.mjs --file <social.json> [--apply] [--env-file .env.migration]');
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
  follows: Array.isArray(raw) ? raw : (raw.follows ?? []),
  reviews: Array.isArray(raw) ? [] : (raw.reviews ?? []),
};

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const authIdIndex = await listAuthIdIndex(admin);
const venueIds = await loadVenueIds(admin);
const eventIds = await loadEventIds(admin);
const artistIds = await loadArtistIds(admin);
const ctx = { authIdIndex, venueIds, eventIds, artistIds };

const fa = analyzeFollows(exp.follows, ctx);
const ra = analyzeReviews(exp.reviews, { authIdIndex, venueIds });

const line = (label, v) => console.log(`  ${label.padEnd(26)} : ${v}`);
console.log('── Pre-flight (follows) ──────────────────────────────────');
line('target', cfg.target);
line('mode', apply ? 'APPLY' : 'dry-run (no writes)');
line('in export', fa.count);
line('mappable', fa.mappable);
line('unmappable', fa.unmappable.length);
line('follower not migrated', fa.missingFollower.length);
line('target not migrated', fa.missingTarget.length);
line('ids needing a remap', fa.remapped.length);
line('duplicate legacy ids', fa.duplicateIds.length);
line('duplicate follows', fa.duplicateFollows.length);
if (fa.unmappable.length) console.log('  ! unmappable:', fa.unmappable.slice(0, 20));
if (fa.missingTarget.length) console.log('  ! missing targets:', fa.missingTarget.slice(0, 20));

console.log('\n── Pre-flight (reviews) ──────────────────────────────────');
line('in export', ra.count);
line('mappable', ra.mappable);
line('unmappable', ra.unmappable.length);
line('author not migrated', ra.missingAuthor.length);
line('venue not migrated', ra.missingVenue.length);
line('ids needing a remap', ra.remapped.length);
line('duplicate legacy ids', ra.duplicateIds.length);
line('duplicate reviews', ra.duplicateReviews.length);
if (ra.unmappable.length) console.log('  ! unmappable:', ra.unmappable.slice(0, 20));
if (ra.missingVenue.length) console.log('  ! missing venues:', ra.missingVenue.slice(0, 20));

if ((fa.duplicateIds.length || ra.duplicateIds.length) && apply) {
  console.error('\nABORT — duplicate legacy ids in the export.');
  process.exit(1);
}
if (fa.mappable === 0 && ra.mappable === 0) {
  console.error('\nABORT — nothing mappable.');
  process.exit(1);
}

const results = { follows: [], reviews: [] };
{
  const seenKeys = new Set();
  const plans = followsNewestFirst(exp.follows.map(mapFollowRow).filter((m) => m.ok));
  for (const plan of plans) {
    results.follows.push(await migrateFollowOne(admin, plan, { apply, ...ctx, seenKeys }));
  }
}
{
  const seenKeys = new Set();
  const plans = reviewsNewestFirst(exp.reviews.map(mapReviewRow).filter((m) => m.ok));
  for (const plan of plans) {
    results.reviews.push(await migrateReviewOne(admin, plan, { apply, authIdIndex, venueIds, seenKeys }));
  }
}

console.log('\n── Result ────────────────────────────────────────────────');
let errored = 0;
let skipped = 0;
for (const k of ['follows', 'reviews']) {
  const tally = results[k].reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
  console.log(`  ${k}:`, JSON.stringify(tally));
  for (const r of results[k]) {
    if (r.action.startsWith('error')) errored += 1;
    if (r.action.startsWith('skipped')) skipped += 1;
    if (r.notes?.length) console.log(`    ${r.kind} ${r.legacyId}: ${r.notes.join('; ')}`);
  }
}

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileSocial(admin, exp);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  social domains reconcile`);
for (const k of ['follows', 'reviews']) {
  console.log(`  ${k}: ${rec[k].pass ? 'PASS' : 'FAIL'}`, JSON.stringify(rec[k].totals));
  const d = rec[k].discrepancies;
  for (const [name, v] of Object.entries(d)) {
    if (Array.isArray(v) && v.length) console.log(`    ${name}:`, JSON.stringify(v.slice(0, 10)));
  }
}

if (skipped) {
  console.log(`\n  ⚠ ${skipped} row(s) skipped (unresolved FK or dedup) — reported above, NOT created.`);
}

if (!apply) {
  console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  process.exit(0);
}
if (!rec.pass || errored) {
  console.error(`\n✗ social migration FAILED (${errored} error row(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log(`\n✓ social migration reconciled${skipped ? ` — ${skipped} skipped (see warning)` : ''}.`);
