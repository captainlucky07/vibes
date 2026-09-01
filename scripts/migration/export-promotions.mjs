#!/usr/bin/env node
/**
 * Phase 1 Step 18 — Base44 `PromotionProduct` + `Campaign` EXPORT.
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-promotions.mjs --out staging-promotions.json
 *
 * Writes { "products": [...], "campaigns": [...] } — the shape
 * `migrate-promotions.mjs --file` consumes. Run once, eyeball, then migrate.
 *
 * The legacy `Promotion` entity is NOT exported here — it is deferred to Phase 2
 * (the Supabase provider `listPromotions` returns `[]`, there is no table).
 *
 * No secrets in the output — only the catalog + campaign fields. The denormalised
 * `venue_name` / `event_name` / `product_name` and the unused `post_id` /
 * `music_preferences` are kept for a faithful record; the migration engine drops them.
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
const out = args.out || 'staging-promotions.json';

const appId = process.env.BASE44_APP_ID;
const token = process.env.BASE44_ADMIN_TOKEN;
if (!appId || !token) {
  console.error('Set BASE44_APP_ID and BASE44_ADMIN_TOKEN (a Base44 admin session token) to export.');
  process.exit(2);
}

const PRODUCT_KEEP = [
  'id', 'created_date', 'updated_date',
  'code', 'name', 'description', 'price_zar', 'billing_period', 'features', 'limits', 'status', 'sort_order',
];
const CAMPAIGN_KEEP = [
  'id', 'created_date', 'updated_date',
  'business_user_id', 'venue_id', 'venue_name', 'event_id', 'event_name', 'post_id',
  'campaign_type', 'objective', 'budget', 'price_zar', 'start_date', 'end_date',
  'target_location', 'target_audience', 'music_preferences', 'age_target',
  'product_code', 'product_name', 'status', 'admin_feedback',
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

const products = (await pull('PromotionProduct', 'sort_order')).map((r) => pick(r, PRODUCT_KEEP));
const campaigns = (await pull('Campaign', '-created_date')).map((r) => pick(r, CAMPAIGN_KEEP));

writeFileSync(out, JSON.stringify({ products, campaigns }, null, 2));
console.log(`Exported ${products.length} promotion products + ${campaigns.length} campaigns → ${out}`);
