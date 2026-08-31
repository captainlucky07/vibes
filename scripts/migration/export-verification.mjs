#!/usr/bin/env node
/**
 * Phase 1 Step 14C — Base44 `VerificationDocument` EXPORT.
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-verification.mjs --out staging-verification.json
 *
 * Reads every Base44 `VerificationDocument` (needs an admin session) and writes a
 * normalised JSON array the migrate step consumes. Run once, eyeball, then feed
 * to `migrate-verification.mjs --file`.
 *
 * The export contains NO secrets. `file_uri` is an OPAQUE Base44 file reference,
 * not a credential — the short-lived signed URL is generated at migrate time and
 * never stored.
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
const out = args.out || 'staging-verification.json';

const appId = process.env.BASE44_APP_ID;
const token = process.env.BASE44_ADMIN_TOKEN;
if (!appId || !token) {
  console.error('Set BASE44_APP_ID and BASE44_ADMIN_TOKEN (a Base44 admin session token) to export.');
  process.exit(2);
}

const KEEP = [
  'id', 'created_date', 'updated_date',
  'owner_id', 'applicant_type', 'application_id',
  'document_type', 'document_label', 'file_uri', 'file_name',
  'status', 'notes', 'uploaded_at',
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
  const batch = await base44.entities.VerificationDocument.list('-created_date', 1000, cursor);
  if (!Array.isArray(batch) || batch.length === 0) break;
  raw.push(...batch);
  if (batch.length < 1000) break;
  cursor += batch.length;
}

const docs = raw.map((r) => {
  const o = {};
  for (const k of KEEP) if (r[k] !== undefined) o[k] = r[k];
  return o;
});

writeFileSync(out, JSON.stringify(docs, null, 2));
console.log(`Exported ${docs.length} Base44 verification documents → ${out}`);
