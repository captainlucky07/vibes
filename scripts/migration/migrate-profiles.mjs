#!/usr/bin/env node
/**
 * Phase 1 Step 6 — PROFILES-domain migration (staging only).
 *
 * Prereq: Step 5 (`migrate-users.mjs --apply`) has already created the
 * `auth.users` rows. This step only lands the descriptive Profiles-domain
 * columns of `public.profiles` for those users, then reconciles.
 *
 *   # dry run (default — writes nothing):
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-profiles.mjs --file staging-users.json
 *
 *   # apply:
 *   MIGRATION_TARGET=staging SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-profiles.mjs --file staging-users.json --apply [--confirm-admins]
 *
 * Safety:
 *   - MIGRATION_TARGET must be `local` or `staging`. No production path.
 *   - Never creates an auth user or a profiles row.
 *   - Never touches coin_balance (Step 5 owns it) or any non-profile domain.
 *   - Idempotent: a re-run computes an empty change set and writes nothing.
 *   - --confirm-admins is required to grant a platform-admin role (Step 5 parity).
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAllAuthUsers } from './lib/supabase-admin.mjs';
import { buildProfilePlan, analyzeProfiles, migrateProfileOne } from './lib/profiles.mjs';
import { reconcileProfiles } from './lib/reconcile-profiles.mjs';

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
const confirmAdmins = Boolean(args['confirm-admins']);
const file = args.file;

if (!file) {
  console.error('Usage: migrate-profiles.mjs --file <export.json> [--apply] [--confirm-admins] [--env-file .env.migration]');
  process.exit(2);
}

let cfg;
try {
  cfg = loadConfig({ envFile: args['env-file'], apply: true }); // profiles migration always needs the service key
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

const users = JSON.parse(readFileSync(file, 'utf8'));
if (!Array.isArray(users)) {
  console.error('Export file must be a JSON array of Base44 users.');
  process.exit(2);
}

const analysis = analyzeProfiles(users);

console.log('── Pre-flight (profiles) ─────────────────────────────────');
console.log(`  target                     : ${cfg.target}`);
console.log(`  mode                       : ${apply ? 'APPLY' : 'dry-run (no writes)'}`);
console.log(`  Base44 users in export     : ${analysis.base44UserCount}`);
console.log(`  mappable profiles          : ${analysis.mappableProfileCount}`);
console.log(`  unmappable                 : ${analysis.unmappable.length}`);
console.log(`  duplicate emails           : ${analysis.duplicateEmails.length}`);
console.log(`  admin users (need --confirm-admins) : ${analysis.adminUsers.length}`);
if (analysis.unmappable.length) console.log('  ! unmappable:', analysis.unmappable.slice(0, 20));
if (analysis.duplicateEmails.length) console.log('  ! duplicate emails:', analysis.duplicateEmails);

if (analysis.duplicateEmails.length && apply) {
  console.error('\nABORT — duplicate emails in the export (email is the natural key for the Step 5 auth match).');
  process.exit(1);
}

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const authByEmail = await listAllAuthUsers(admin);
console.log(`  auth users present         : ${authByEmail.size}`);

const results = [];
for (const u of users) {
  const p = buildProfilePlan(u);
  if (!p.ok) continue;
  results.push(await migrateProfileOne(admin, p, { apply, confirmAdmins, authByEmail }));
}

const tally = results.reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
console.log('\n── Result ────────────────────────────────────────────────');
for (const [k, v] of Object.entries(tally)) console.log(`  ${k.padEnd(28)} : ${v}`);

const changedRows = results.filter((r) => r.changed.length);
if (changedRows.length) {
  console.log('\n  field changes:');
  for (const r of changedRows.slice(0, 50)) console.log(`   ${r.email}: ${r.changed.join(', ')}`);
}
const withNotes = results.filter((r) => r.notes.length);
if (withNotes.length) {
  console.log('\n  notes:');
  for (const r of withNotes.slice(0, 50)) console.log(`   ${r.email}: ${r.notes.join('; ')}`);
}
const errors = results.filter((r) => r.action.startsWith('error'));

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileProfiles(admin, users);
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  profiles reconcile`);
console.log('  totals    :', JSON.stringify(rec.totals, null, 2));
console.log('  discrepancies:', JSON.stringify(rec.discrepancies, null, 2));

if (!apply) console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
if (errors.length || !rec.pass) {
  console.error(`\n✗ ${errors.length} row error(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}.`);
  process.exit(1);
}
console.log('\n✓ profiles migration reconciled.');
