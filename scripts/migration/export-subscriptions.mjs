#!/usr/bin/env node
/**
 * Phase 1 Step 17 — Base44 `SubscriptionPlan` + `BusinessSubscription` EXPORT.
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-subscriptions.mjs --out staging-subscriptions.json
 *
 * Writes { "plans": [...], "subscriptions": [...] } — the shape
 * `migrate-subscriptions.mjs --file` consumes. Run once, eyeball, then migrate.
 *
 * No secrets in the output — only the catalog + subscription fields. The
 * denormalised `venue_id` / `venue_name` are kept here so the file stays a
 * faithful record; the migration engine drops them.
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
const out = args.out || 'staging-subscriptions.json';

const appId = process.env.BASE44_APP_ID;
const token = process.env.BASE44_ADMIN_TOKEN;
if (!appId || !token) {
  console.error('Set BASE44_APP_ID and BASE44_ADMIN_TOKEN (a Base44 admin session token) to export.');
  process.exit(2);
}

const PLAN_KEEP = [
  'id', 'created_date', 'updated_date',
  'code', 'name', 'description', 'price_zar', 'billing_period', 'features',
  'max_events', 'featured_slots', 'analytics_access', 'priority_support',
  'status', 'sort_order',
];
const SUB_KEEP = [
  'id', 'created_date', 'updated_date',
  'business_user_id', 'venue_id', 'venue_name',
  'plan_id', 'plan_code', 'plan_name',
  'status', 'started_at', 'renews_at', 'requested_at', 'billing_history',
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

async function pull(entity, order) {
  const rows = [];
  let cursor = 0;
  for (;;) {
    const batch = await base44.entities[entity].list(order, 1000, cursor);
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < 1000) break;
    cursor += batch.length;
  }
  return rows;
}

const pick = (row, keep) => {
  const o = {};
  for (const k of keep) if (row[k] !== undefined) o[k] = row[k];
  return o;
};

const plans = (await pull('SubscriptionPlan', 'sort_order')).map((r) => pick(r, PLAN_KEEP));
const subscriptions = (await pull('BusinessSubscription', '-created_date')).map((r) => pick(r, SUB_KEEP));

writeFileSync(out, JSON.stringify({ plans, subscriptions }, null, 2));
console.log(`Exported ${plans.length} plans + ${subscriptions.length} business subscriptions → ${out}`);
