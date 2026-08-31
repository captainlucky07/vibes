#!/usr/bin/env node
/**
 * Phase 1 Step 14C — VERIFICATION-DOCUMENT migration (staging only).
 *
 * Prereqs: Step 5 (users), Step 14B (business applications).
 *
 *   # dry run (pre-flight + plan + reconcile; no writes, no Base44 calls)
 *   MIGRATION_TARGET=local SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=… \
 *   node scripts/migration/migrate-verification.mjs --file staging-verification.json
 *
 *   # apply (needs BASE44_APP_ID + BASE44_ADMIN_TOKEN to sign + fetch the private files)
 *   MIGRATION_TARGET=staging SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
 *   BASE44_APP_ID=… BASE44_ADMIN_TOKEN=… \
 *   node scripts/migration/migrate-verification.mjs --file staging-verification.json --apply
 *
 * Export file: a JSON array of Base44 `VerificationDocument` records.
 *
 * Each Base44 document → a `verification_documents` row hanging off ONE open
 * `verification_requests` row per business (subject_type='business',
 * subject_id=businesses.id, application_id from Step 14B). The Base44
 * `VerificationDocument.id` is preserved. The PRIVATE Base44 file is fetched via a
 * short-lived signed URL and re-homed to `verification/{uploaded_by}/{uuid}.{ext}`.
 *
 * Safety: MIGRATION_TARGET ∈ {local,staging}; no production path. A failed
 * download leaves the source untouched and creates NO row. Idempotent.
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { adminClient, listAuthIdIndex } from './lib/supabase-admin.mjs';
import {
  mapVerificationDocumentRow, analyzeVerificationDocuments, migrateVerificationDocumentOne,
  extFor,
} from './lib/verification.mjs';
import { reconcileVerification } from './lib/reconcile-verification.mjs';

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
  console.error('Usage: migrate-verification.mjs --file <verification.json> [--apply] [--limit N] [--orphans]');
  process.exit(2);
}
const scanOrphans = Boolean(args.orphans);

let cfg;
try {
  cfg = loadConfig({ envFile: args['env-file'], apply: true });
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

const raw = JSON.parse(readFileSync(file, 'utf8'));
const rows = (Array.isArray(raw) ? raw : (raw.verificationDocuments ?? raw.documents ?? []))
  .slice(0, limit === Infinity ? undefined : limit);

const admin = adminClient(cfg.supabaseUrl, cfg.serviceRoleKey);
const authIdIndex = await listAuthIdIndex(admin);

// every business_applications.id (Step 14B preserved the Base44 UUID as the PK)
const applicationIds = new Set();
{
  const { data } = await admin.from('business_applications').select('id');
  for (const r of data ?? []) applicationIds.add(String(r.id).toLowerCase());
}

/** Build the private-file fetcher (Base44 signed URL → bytes). --apply only. */
async function makeSignAndDownload() {
  const { appId, adminToken, appBaseUrl } = cfg.base44;
  if (!appId || !adminToken) {
    console.error('APPLY needs BASE44_APP_ID + BASE44_ADMIN_TOKEN to sign + fetch the private verification files.');
    process.exit(2);
  }
  const { createClient } = await import('@base44/sdk');
  const b = createClient({ appId, token: adminToken, serverUrl: '', requiresAuth: false, appBaseUrl });
  const svc = b.asServiceRole ?? b;
  return async (fileUri) => {
    const { signed_url: signedUrl } = await svc.integrations.Core.CreateFileSignedUrl({ file_uri: fileUri, expires_in: 300 });
    if (!signedUrl) return null;
    const res = await fetch(signedUrl);
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { bytes, contentType, ext: extFor(contentType, fileUri) };
  };
}
const signAndDownload = apply
  ? await makeSignAndDownload()
  : async () => { throw new Error('dry-run must not fetch'); };

const a = analyzeVerificationDocuments(rows, { authIdIndex, applicationIds });

const line = (label, v) => console.log(`  ${String(label).padEnd(26)} : ${v}`);
console.log('── Pre-flight (verification documents) ───────────────────');
line('target', cfg.target);
line('mode', apply ? 'APPLY' : 'dry-run (no writes)');
line('in export', a.count);
line('mappable', a.mappable);
line('unmappable', a.unmappable.length);
line('owner not migrated', a.missingOwner.length);
line('application not migrated', a.missingApplication.length);
line('ids needing a remap', a.remapped.length);
line('duplicate legacy ids', a.duplicateIds.length);
if (a.unmappable.length) console.log('  ! unmappable:', a.unmappable.slice(0, 20));
if (a.missingApplication.length) console.log('  ! missing applications:', a.missingApplication.slice(0, 20));

if (a.duplicateIds.length && apply) {
  console.error('\nABORT — duplicate legacy document ids in the export.');
  process.exit(1);
}
if (a.mappable === 0) {
  console.error('\nABORT — nothing to do.');
  process.exit(1);
}

const seenRequests = new Map();
const results = [];
// newest first so the open request carries the newest application_id
const plans = rows.map(mapVerificationDocumentRow).filter((m) => m.ok)
  .sort((x, y) => y.createdMs - x.createdMs);
for (const plan of plans) {
  results.push(await migrateVerificationDocumentOne(admin, plan, {
    apply, authIdIndex, signAndDownload, seenRequests,
  }));
}

console.log('\n── Result ────────────────────────────────────────────────');
const tally = results.reduce((t, r) => ((t[r.action] = (t[r.action] ?? 0) + 1), t), {});
console.log('  documents:', JSON.stringify(tally));
let errored = 0;
let skipped = 0;
for (const r of results) {
  if (r.action.startsWith('error')) errored += 1;
  if (r.action.startsWith('skipped')) skipped += 1;
  if (r.notes?.length) console.log(`    ${r.legacyId}: ${r.notes.join('; ')}`);
}

console.log('\n── Reconciliation (read-only) ────────────────────────────');
const rec = await reconcileVerification(admin, rows, { orphans: scanOrphans });
console.log(`  ${rec.pass ? 'PASS' : 'FAIL'}  verification reconcile`, JSON.stringify(rec.totals));
for (const [name, v] of Object.entries(rec.discrepancies)) {
  if (Array.isArray(v) && v.length) console.log(`    ${name}:`, JSON.stringify(v.slice(0, 10)));
}

if (skipped) console.log(`\n  ⚠ ${skipped} document(s) skipped — reported above, NOT created.`);

if (!apply) {
  console.log('\n(dry-run — pass --apply to write. Nothing was changed, no Base44 files were fetched.)');
  process.exit(0);
}
if (!rec.pass || errored) {
  console.error(`\n✗ verification migration FAILED (${errored} error row(s); reconcile ${rec.pass ? 'passed' : 'FAILED'}).`);
  process.exit(1);
}
console.log(`\n✓ verification migration reconciled${skipped ? ` — ${skipped} skipped (see warning)` : ''}.`);
