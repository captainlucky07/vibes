#!/usr/bin/env node
/**
 * Phase 1 Step 12 / 22 — Base44 engagement-domain EXPORT (staging migration input).
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-engagement.mjs --out staging-engagement.json [--dry-run]
 *
 * Source      : Base44 `CheckIn`, `RewardTransaction`.
 * Destination : `public.check_ins` via `migrate-engagement.mjs --file`.
 *               CHECK-INS are migrated as historical facts (`coins_awarded`
 *               carried as-is; NO new `reward_ledger` row — Step 5 already
 *               migrated the full balance as the opening ledger row).
 *               `RewardTransaction` rows are NOT written — they are consumed
 *               ONLY by the read-only reward invariant checks
 *               (`coin_balance == sum(reward_ledger.delta)` etc.).
 *               An unresolved venue → skipped (NOT NULL + restrict). Idempotent.
 *
 * Output shape: { "checkIns": [...], "rewards": [...] }
 *
 * No secrets in the output. No production path — see lib/export-base44.mjs.
 */
import {
  parseArgs, assertNotProduction, requireBase44Creds, base44Client, pullAll,
  pickAll, summarize, writeExport,
} from './lib/export-base44.mjs';

const args = parseArgs(process.argv.slice(2));
const out = args.out || 'staging-engagement.json';
const dryRun = Boolean(args['dry-run']);

assertNotProduction();
const creds = requireBase44Creds();

// Superset of what `lib/checkins.mjs` reads + system fields + denormalised
// `user_name` / `venue_name`. `lat` / `lng` are kept as a faithful record;
// their public-read exposure is a separate migration `0020` decision (runbook P7).
const CHECKIN_KEEP = [
  'id', 'created_date', 'updated_date',
  'user_id', 'user_name', 'venue_id', 'venue_name', 'event_id',
  'verified', 'method', 'lat', 'lng', 'coins_awarded',
];
// Consumed only by the reward invariant checks (user_id + delta); the rest is a
// faithful record of the Base44 ledger.
const REWARD_KEEP = [
  'id', 'created_date', 'updated_date',
  'user_id', 'delta', 'reason', 'ref_type', 'ref_id', 'balance_after',
];

const base44 = await base44Client(creds);
const [checkInsRaw, rewardsRaw] = await Promise.all([
  pullAll(base44, 'CheckIn', '-created_date'),
  pullAll(base44, 'RewardTransaction', '-created_date'),
]);

const data = {
  checkIns: pickAll(checkInsRaw, CHECKIN_KEEP),
  rewards: pickAll(rewardsRaw, REWARD_KEEP),
};

writeExport(out, data, {
  dryRun,
  summaries: [
    summarize('checkIns', data.checkIns, ['user_id', 'venue_id']),
    summarize('rewards', data.rewards, ['user_id', 'delta']),
  ],
});
