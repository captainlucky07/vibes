#!/usr/bin/env node
/**
 * Phase 1 Step 16 — Base44 `Booking` EXPORT.
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-bookings.mjs --out staging-bookings.json
 *
 * Reads every Base44 `Booking` (needs an admin session) and writes a normalised
 * JSON array the migrate step consumes. Run once, eyeball, then feed to
 * `migrate-bookings.mjs --file`.
 *
 * The export contains no secrets — only the booking fields listed below. The
 * denormalised `venue_name` / `event_name` / `venue_owner_id` are kept here so
 * the file stays a faithful record; the migration engine drops them.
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
const out = args.out || 'staging-bookings.json';

const appId = process.env.BASE44_APP_ID;
const token = process.env.BASE44_ADMIN_TOKEN;
if (!appId || !token) {
  console.error('Set BASE44_APP_ID and BASE44_ADMIN_TOKEN (a Base44 admin session token) to export.');
  process.exit(2);
}

const KEEP = [
  'id', 'created_date', 'updated_date', 'created_by_id',
  'venue_id', 'venue_name', 'venue_owner_id',
  'event_id', 'event_name',
  'customer_name', 'customer_phone', 'customer_email',
  'date', 'time', 'package_name', 'guests',
  'preferred_staff_id', 'preferred_staff_name',
  'status', 'reference', 'notes',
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
  const batch = await base44.entities.Booking.list('-created_date', 1000, cursor);
  if (!Array.isArray(batch) || batch.length === 0) break;
  raw.push(...batch);
  if (batch.length < 1000) break;
  cursor += batch.length;
}

const bookings = raw.map((r) => {
  const o = {};
  for (const k of KEEP) if (r[k] !== undefined) o[k] = r[k];
  return o;
});

writeFileSync(out, JSON.stringify(bookings, null, 2));
console.log(`Exported ${bookings.length} Base44 bookings → ${out}`);
