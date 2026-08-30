#!/usr/bin/env node
/**
 * Phase 1 Step 5 — Base44 user EXPORT.
 *
 *   node scripts/migration/export-users.mjs --out staging-users.json
 *
 * Reads every Base44 `User` record (needs an admin session — set
 * BASE44_APP_ID + BASE44_ADMIN_TOKEN, optionally BASE44_APP_BASE_URL) and writes
 * a normalised JSON array the import step consumes. Run this ONCE, eyeball the
 * output, then feed it to `migrate-users.mjs`.
 *
 * The export contains NO passwords and NO secrets — just the profile fields
 * listed in scripts/migration/README.md.
 */
import { writeFileSync } from 'node:fs';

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

const out = args.out || 'staging-users.json';
const appId = process.env.BASE44_APP_ID;
const token = process.env.BASE44_ADMIN_TOKEN;

if (!appId || !token) {
  console.error(
    'Set BASE44_APP_ID and BASE44_ADMIN_TOKEN (a Base44 admin session token) to export.\n' +
      'These are read-only credentials for the export and are never written to disk.',
  );
  process.exit(2);
}

const KEEP = [
  'id', 'email', 'email_confirmed', 'email_verified', 'verified', 'created_date',
  'display_name', 'full_name', 'username', 'phone', 'date_of_birth', 'city', 'bio',
  'avatar_url', 'music_tastes', 'nightlife_interests', 'budget_preference', 'lat', 'lng',
  'role', 'roles', 'primary_role', 'coin_balance', 'is_verified', 'verification_type',
  'status', 'deactivation_reason',
];

const { createClient } = await import('@base44/sdk');
const base44 = createClient({
  appId,
  token,
  functionsVersion: process.env.BASE44_FUNCTIONS_VERSION,
  serverUrl: '',
  requiresAuth: false,
  appBaseUrl: process.env.BASE44_APP_BASE_URL,
});

const raw = [];
// paginate defensively — Base44 list caps page size
let cursor = 0;
for (;;) {
  const batch = await base44.entities.User.list('-created_date', 1000, cursor);
  if (!Array.isArray(batch) || batch.length === 0) break;
  raw.push(...batch);
  if (batch.length < 1000) break;
  cursor += batch.length;
}

const users = raw.map((u) => {
  const o = {};
  for (const k of KEEP) if (u[k] !== undefined) o[k] = u[k];
  return o;
});

writeFileSync(out, JSON.stringify(users, null, 2));
console.log(`Exported ${users.length} Base44 users → ${out}`);
