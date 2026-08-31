#!/usr/bin/env node
/**
 * Phase 1 Step 9 — ARTISTS-domain migration (staging only).
 *
 * Migrates Base44 Artist / PromoterProfile / StaffProfile / EventArtist into
 * `public.artists` / `public.promoter_profiles` / `public.staff_profiles` /
 * `public.event_artists`, then reconciles.
 *
 * Prereqs: Step 5 (users), Step 7 (venues), Step 8 (events).
 *
 *   # dry run (pre-flight only)
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-artists.mjs --file staging-artists.json
 *
 *   # apply
 *   MIGRATION_TARGET=staging SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-artists.mjs --file staging-artists.json --apply
 *
 * The export file is a JSON object with any of these array keys:
 *   { "artists": [...], "promoters": [...], "staff": [...], "eventArtists": [...] }
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path. Never creates a
 * profile, venue, event or auth user to satisfy an FK. Unresolved FK → skipped +
 * reported. Duplicates (unique user_id / event+artist) → newest kept, rest
 * skipped + reported. Idempotent. Aborts before writing on duplicate legacy ids.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import {
  mapArtistRow, mapPromoterRow, mapStaffRow, mapEventArtistRow, newestFirst,
  migrateArtistOne, migratePromoterOne, migrateStaffOne, migrateEventArtistOne,
  analyzeArtistsExport, loadArtistIds, loadEventIds,
} from './lib/artists.mjs';
import { loadVenueIds } from './lib/events.mjs';
import { reconcileArtists } from './lib/reconcile-artists.mjs';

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
  console.error('Usage: migrate-artists.mjs --file <artists.json> [--apply] [--env-file .env.migration]');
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
const exp = Array.isArray(raw)
  ? { artists: raw, promoters: [], staff: [], eventArtists: [] }
  : {
    artists: raw.artists ?? [],
    promoters: raw.promoters ?? raw.promoterProfiles ?? [],
    staff: raw.staff ?? raw.staffProfiles ?? [],
    eventArtists: raw.eventArtists ?? raw.event_artists ?? [],
  };

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const authIdIndex = await listAuthIdIndex(admin);
const venueIds = await loadVenueIds(admin);
const eventIds = await loadEventIds(admin);
let artistIds = await loadArtistIds(admin);

const analysis = analyzeArtistsExport(exp, { authIdIndex, venueIds, eventIds });

const line = (label, v) => console.log(`  ${label.padEnd(26)} : ${v}`);
console.log('── Pre-flight (artists) ──────────────────────────────────');
line('target', cfg.target);
line('mode', apply ? 'APPLY' : 'dry-run (no writes)');
for (const k of ['artists', 'promoters', 'staff', 'eventArtists']) {
  const s = analysis[k];
  console.log(`  ${k}:`);
  line('  in export', s.count);
  line('  mappable', s.mappable);
  line('  unmappable', s.unmappable.length);
  line('  user not migrated', s.missingUser.length);
  if (s.missingParent.length) line('  parent not migrated', s.missingParent.length);
  line('  ids needing a remap', s.remapped.length);
  line('  duplicate legacy ids', s.duplicateIds.length);
  line('  duplicate user/pair', s.duplicateUsers.length);
  if (s.unmappable.length) console.log('    ! unmappable:', s.unmappable.slice(0, 20));
  if (s.missingParent.length) console.log('    ! missing parents:', s.missingParent.slice(0, 20));
  if (s.duplicateIds.length) console.log('    ! duplicate ids:', s.duplicateIds);
}

const anyDupIds = ['artists', 'promoters', 'staff', 'eventArtists'].some((k) => analysis[k].duplicateIds.length);
if (anyDupIds && apply) {
  console.error('\nABORT — duplicate legacy ids in the export.');
  process.exit(1);
}
const anyMappable = ['artists', 'promoters', 'staff', 'eventArtists'].some((k) => analysis[k].mappable > 0);
if (!anyMappable) {
  console.error('\nABORT — nothing mappable.');
  process.exit(1);
}

const results = { artists: [], promoters: [], staff: [], eventArtists: [] };

// 1) artists
{
  const seenUsers = new Set();
  for (const src of newestFirst(exp.artists.map(mapArtistRow).filter((m) => m.ok))) {
    results.artists.push(await migrateArtistOne(admin, src, { apply, authIdIndex, seenUsers }));
  }
}
// 2) promoters
{
  const seenUsers = new Set();
  for (const src of newestFirst(exp.promoters.map(mapPromoterRow).filter((m) => m.ok))) {
    results.promoters.push(await migratePromoterOne(admin, src, { apply, authIdIndex, seenUsers }));
  }
}
// 3) staff (needs venues)
{
  const seenUsers = new Set();
  for (const src of newestFirst(exp.staff.map(mapStaffRow).filter((m) => m.ok))) {
    results.staff.push(await migrateStaffOne(admin, src, { apply, authIdIndex, venueIds, seenUsers }));
  }
}
// 4) event_artists (needs events + the artists just migrated)
if (apply) artistIds = await loadArtistIds(admin);
{
  const seenPairs = new Set();
  for (const src of newestFirst(exp.eventArtists.map(mapEventArtistRow).filter((m) => m.ok))) {
    results.eventArtists.push(
      await migrateEventArtistOne(admin, src, { apply, eventIds, artistIds, authIdIndex, seenPairs }),
    );
  }
}

console.log('\n── Result ────────────────────────────────────────────────');
let errored = 0;
let skipped = 0;
for (const k of ['artists', 'promoters', 'staff', 'eventArtists']) {
  const tally = results[k].reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
  console.log(`  ${k}:`, JSON.stringify(tally));
  for (const r of results[k]) {
    if (r.action.startsWith('error')) errored += 1;
    if (r.action.startsWith('skipped')) skipped += 1;
    if (r.notes?.length) console.log(`    ${r.kind} ${r.legacyId}: ${r.notes.join('; ')}`);
  }
}

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileArtists(admin, exp);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  artists domain reconcile`);
for (const k of ['artists', 'promoters', 'staff', 'eventArtists']) {
  console.log(`  ${k}: ${rec[k].pass ? 'PASS' : 'FAIL'}`, JSON.stringify(rec[k].totals));
  const d = rec[k].discrepancies;
  const hot = Object.entries(d).filter(([, v]) => Array.isArray(v) && v.length);
  for (const [name, v] of hot) console.log(`    ${name}:`, JSON.stringify(v.slice(0, 10)));
}

if (skipped) {
  console.log(`\n  ⚠ ${skipped} row(s) skipped (unresolved FK or dedup) — reported above, NOT created.`);
}

if (!apply) {
  console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  process.exit(0);
}
if (!rec.pass || errored) {
  console.error(`\n✗ artists migration FAILED (${errored} error row(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log(`\n✓ artists migration reconciled${skipped ? ` — ${skipped} skipped (see warning)` : ''}.`);
