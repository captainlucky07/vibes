#!/usr/bin/env node
/**
 * Phase 1 Step 14B — Base44 `BusinessApplication` EXPORT.
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-business-applications.mjs --out staging-business-applications.json
 *
 * Reads every Base44 `BusinessApplication` (needs an admin session) and writes a
 * normalised JSON array the migrate step consumes. Run once, eyeball, then feed
 * to `migrate-business-applications.mjs --file`.
 *
 * The export contains no secrets — only the application fields listed below.
 * Base44-only write-only fields (address / website / social_links /
 * representative_* / license_number / category / cover_url / photos / owner_name)
 * are NOT dropped here so the file stays a faithful source of record; the
 * migration engine drops them (D2).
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
const out = args.out || 'staging-business-applications.json';

const appId = process.env.BASE44_APP_ID;
const token = process.env.BASE44_ADMIN_TOKEN;
if (!appId || !token) {
  console.error('Set BASE44_APP_ID and BASE44_ADMIN_TOKEN (a Base44 admin session token) to export.');
  process.exit(2);
}

const KEEP = [
  'id', 'created_date', 'updated_date',
  'owner_id', 'owner_name', 'owner_email',
  'business_name', 'trading_name', 'business_type', 'registration_number', 'vat_number',
  'address', 'city', 'description', 'cover_url', 'contact_email', 'contact_phone',
  'category', 'website', 'social_links', 'logo_url', 'photos',
  'liquor_license', 'license_number', 'representative_name', 'representative_id',
  'status', 'admin_feedback', 'submitted_at', 'reviewed_at', 'reviewed_by', 'venue_id',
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
let cursor = 0;
for (;;) {
  const batch = await base44.entities.BusinessApplication.list('-created_date', 1000, cursor);
  if (!Array.isArray(batch) || batch.length === 0) break;
  raw.push(...batch);
  if (batch.length < 1000) break;
  cursor += batch.length;
}

const apps = raw.map((r) => {
  const o = {};
  for (const k of KEEP) if (r[k] !== undefined) o[k] = r[k];
  return o;
});

writeFileSync(out, JSON.stringify(apps, null, 2));
console.log(`Exported ${apps.length} Base44 business applications → ${out}`);
