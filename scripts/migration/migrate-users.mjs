#!/usr/bin/env node
/**
 * Phase 1 Step 5 — Base44 → Supabase user IMPORT (staging only).
 *
 *   # dry run (default — writes nothing):
 *   MIGRATION_TARGET=local \
 *   SUPABASE_URL=http://127.0.0.1:54321 \
 *   node scripts/migration/migrate-users.mjs --file staging-users.json
 *
 *   # apply:
 *   MIGRATION_TARGET=staging SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/migration/migrate-users.mjs --file staging-users.json --apply [--confirm-admins]
 *
 * Safety:
 *   - MIGRATION_TARGET must be `local` or `staging`. There is no production path.
 *   - Without --apply nothing is written (dry-run + reconciliation preview).
 *   - Aborts before writing if the pre-flight finds unsafe discrepancies.
 *   - Idempotent: re-running is a no-op for already-migrated users.
 *   - SUPABASE_SERVICE_ROLE_KEY stays in this process. Never logged, never saved.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { mapUser, analyzeExport } from './lib/mapping.mjs';
import { adminClient, listAllAuthUsers } from './lib/supabase-admin.mjs';
import { migrateOne } from './lib/migrate.mjs';
import { reconcile } from './lib/reconcile.mjs';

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
  console.error('Usage: migrate-users.mjs --file <export.json> [--apply] [--confirm-admins] [--env-file .env.migration]');
  process.exit(2);
}

let cfg;
try {
  cfg = loadConfig({ envFile: args['env-file'], apply });
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

const users = JSON.parse(readFileSync(file, 'utf8'));
if (!Array.isArray(users)) {
  console.error('Export file must be a JSON array of Base44 users.');
  process.exit(2);
}

const analysis = analyzeExport(users);

console.log('── Pre-flight ─────────────────────────────────────────────');
console.log(`  target                     : ${cfg.target}`);
console.log(`  mode                       : ${apply ? 'APPLY' : 'dry-run (no writes)'}`);
console.log(`  Base44 users in export     : ${analysis.base44UserCount}`);
console.log(`  mappable users             : ${analysis.mappableUserCount}`);
console.log(`  expected Supabase users    : ${analysis.expectedSupabaseUserCount}`);
console.log(`  invalid / missing email    : ${analysis.invalidEmail.length}`);
console.log(`  users needing a new UUID   : ${analysis.generatedUuid.length}`);
console.log(`  duplicate emails           : ${analysis.duplicateEmails.length}`);
console.log(`  admin users (need --confirm-admins) : ${analysis.adminUsers.length}`);
console.log(`  total opening coin balance  : ${analysis.totalOpeningCoins}`);

if (analysis.invalidEmail.length) {
  console.log('  ! invalid emails:', analysis.invalidEmail.slice(0, 20));
}
if (analysis.duplicateEmails.length) {
  console.log('  ! duplicate emails:', analysis.duplicateEmails);
}

// ---- unsafe-discrepancy gate --------------------------------------------
const blockers = [];
if (analysis.duplicateEmails.length) blockers.push('duplicate emails in the export (email is the natural key)');
if (analysis.mappableUserCount === 0) blockers.push('nothing mappable');
if (analysis.adminUsers.length && confirmAdmins && !apply) {
  // fine in dry-run
}
if (blockers.length && apply) {
  console.error('\nABORT — unsafe discrepancies:\n  - ' + blockers.join('\n  - '));
  process.exit(1);
}

// ---- against the live stack -------------------------------------------
let existingByEmail = new Map();
if (cfg.supabaseUrl && cfg.serviceRoleKey) {
  const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
  existingByEmail = await listAllAuthUsers(admin);
  console.log(`  auth users already present : ${existingByEmail.size}`);

  const plans = [];
  const results = [];
  for (const u of users) {
    const m = mapUser(u);
    if (!m.ok) continue;
    plans.push(m.plan);
    const r = await migrateOne(admin, m.plan, { apply, confirmAdmins, existingByEmail });
    results.push(r);
  }

  const tally = results.reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
  console.log('\n── Result ────────────────────────────────────────────────');
  for (const [k, v] of Object.entries(tally)) console.log(`  ${k.padEnd(28)} : ${v}`);
  const withNotes = results.filter((r) => r.notes?.length);
  if (withNotes.length) {
    console.log('\n  notes:');
    for (const r of withNotes.slice(0, 40)) console.log(`   ${r.email}: ${r.notes.join('; ')}`);
  }

  if (apply) {
    console.log('\n── Reconciliation ────────────────────────────────────────');
    const rec = await reconcile(admin, analysis, plans);
    for (const [k, v] of Object.entries(rec.checks)) {
      console.log(`  ${v ? 'PASS' : 'FAIL'}  ${k}`);
    }
    console.log('  detail:', JSON.stringify(rec.detail, null, 2));
    if (!rec.pass) process.exit(1);
    console.log('\n✓ migration reconciled.');
  } else {
    console.log('\n(dry-run — pass --apply to write. Nothing was changed.)');
  }
} else {
  console.log('\n(no SUPABASE_SERVICE_ROLE_KEY — mapping/pre-flight only. Set it to talk to the stack.)');
}
