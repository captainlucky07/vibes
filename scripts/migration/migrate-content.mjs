#!/usr/bin/env node
/**
 * Phase 1 Step 11 — POSTS + COMMENTS + LIKES migration (staging only).
 *
 * Prereqs: Step 5 (users), Step 7 (venues), Step 8 (events).
 *
 *   # dry run (pre-flight only)
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-content.mjs --file staging-content.json
 *
 *   # apply
 *   MIGRATION_TARGET=staging SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-content.mjs --file staging-content.json --apply
 *
 * The export file is a JSON object: { "posts": [...], "comments": [...], "likes": [...] }.
 *
 * MEDIA: `media_url` (a Base44 CDN URL) is preserved VERBATIM in `media_path`.
 * Step 11 migrates posts at the data/service layer only — the dedicated Storage
 * migration is a later step and never rewrites these URLs.
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path. Never creates
 * a user / venue / event / post to satisfy an FK. Unresolved FK → skipped +
 * reported. Duplicate likes → newest kept, rest reported. Idempotent. Aborts
 * before writing on duplicate legacy ids.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import { loadVenueIds } from './lib/events.mjs';
import { loadEventIds } from './lib/artists.mjs';
import { mapPostRow, analyzePosts, migratePostOne, loadPostIds } from './lib/posts.mjs';
import { mapCommentRow, analyzeComments, migrateCommentOne } from './lib/comments.mjs';
import { mapLikeRow, analyzeLikes, migrateLikeOne, newestFirst as likesNewestFirst } from './lib/likes.mjs';
import { reconcileContent } from './lib/reconcile-content.mjs';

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
  console.error('Usage: migrate-content.mjs --file <content.json> [--apply] [--env-file .env.migration]');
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
  posts: Array.isArray(raw) ? raw : (raw.posts ?? []),
  comments: Array.isArray(raw) ? [] : (raw.comments ?? []),
  likes: Array.isArray(raw) ? [] : (raw.likes ?? []),
};

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const authIdIndex = await listAuthIdIndex(admin);
const venueIds = await loadVenueIds(admin);
const eventIds = await loadEventIds(admin);
let postIds = await loadPostIds(admin);

const pa = analyzePosts(exp.posts, { authIdIndex, venueIds, eventIds });
const ca = analyzeComments(exp.comments, { authIdIndex, postIds });
const la = analyzeLikes(exp.likes, { authIdIndex, postIds });

const line = (label, v) => console.log(`  ${label.padEnd(24)} : ${v}`);
console.log('── Pre-flight (posts) ────────────────────────────────────');
line('target', cfg.target);
line('mode', apply ? 'APPLY' : 'dry-run (no writes)');
line('in export', pa.count);
line('mappable', pa.mappable);
line('unmappable', pa.unmappable.length);
line('author not migrated', pa.missingAuthor.length);
line('venue/event not migrated', pa.missingParent.length);
line('ids needing a remap', pa.remapped.length);
line('duplicate legacy ids', pa.duplicateIds.length);
if (pa.unmappable.length) console.log('  ! unmappable:', pa.unmappable.slice(0, 20));
if (pa.missingParent.length) console.log('  ! missing parents:', pa.missingParent.slice(0, 20));

console.log('\n── Pre-flight (comments / likes) ─────────────────────────');
line('comments in export', ca.count);
line('  mappable / unmappable', `${ca.mappable} / ${ca.unmappable.length}`);
line('  author / post missing', `${ca.missingAuthor.length} / ${ca.missingPost.length}`);
line('likes in export', la.count);
line('  mappable / unmappable', `${la.mappable} / ${la.unmappable.length}`);
line('  user / post missing', `${la.missingUser.length} / ${la.missingPost.length}`);
line('  duplicate likes', la.duplicateLikes.length);

if ((pa.duplicateIds.length || ca.duplicateIds.length) && apply) {
  console.error('\nABORT — duplicate legacy ids in the export.');
  process.exit(1);
}
if (pa.mappable === 0 && ca.mappable === 0 && la.mappable === 0) {
  console.error('\nABORT — nothing mappable.');
  process.exit(1);
}

const results = { posts: [], comments: [], likes: [] };

// 1) posts
for (const src of exp.posts.map(mapPostRow).filter((m) => m.ok)) {
  results.posts.push(await migratePostOne(admin, src, { apply, authIdIndex, venueIds, eventIds }));
}
// 2) comments (needs the posts just migrated)
if (apply) postIds = await loadPostIds(admin);
for (const src of exp.comments.map(mapCommentRow).filter((m) => m.ok)) {
  results.comments.push(await migrateCommentOne(admin, src, { apply, authIdIndex, postIds }));
}
// 3) likes (needs posts)
{
  const seenKeys = new Set();
  for (const src of likesNewestFirst(exp.likes.map(mapLikeRow).filter((m) => m.ok))) {
    results.likes.push(await migrateLikeOne(admin, src, { apply, authIdIndex, postIds, seenKeys }));
  }
}

console.log('\n── Result ────────────────────────────────────────────────');
let errored = 0;
let skipped = 0;
for (const k of ['posts', 'comments', 'likes']) {
  const tally = results[k].reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
  console.log(`  ${k}:`, JSON.stringify(tally));
  for (const r of results[k]) {
    if (r.action.startsWith('error')) errored += 1;
    if (r.action.startsWith('skipped')) skipped += 1;
    if (r.notes?.length) console.log(`    ${r.kind} ${r.legacyId}: ${r.notes.join('; ')}`);
  }
}

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileContent(admin, exp);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  content domains reconcile`);
for (const k of ['posts', 'comments', 'likes']) {
  console.log(`  ${k}: ${rec[k].pass ? 'PASS' : 'FAIL'}`, JSON.stringify(rec[k].totals));
  for (const [name, v] of Object.entries(rec[k].discrepancies)) {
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
  console.error(`\n✗ content migration FAILED (${errored} error row(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log(`\n✓ content migration reconciled${skipped ? ` — ${skipped} skipped (see warning)` : ''}.`);
