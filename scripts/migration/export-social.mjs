#!/usr/bin/env node
/**
 * Phase 1 Step 10 / 22 — Base44 social-domain EXPORT (staging migration input).
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-social.mjs --out staging-social.json [--dry-run]
 *
 * Source      : Base44 `Follow`, `Review`.
 * Destination : `public.follows` / `public.reviews`, via `migrate-social.mjs
 *               --file` — which routes the untyped `target_id` into the typed
 *               FK column by `target_type`, resolves `follower_id` / `user_id` /
 *               `venue_id` (skips, never fabricates), enforces the unique
 *               follow / one-review-per-author keys newest-first, treats a bad
 *               rating as unmappable (never rounds), and is idempotent.
 *
 * Output shape: { "follows": [...], "reviews": [...] }
 *
 * No secrets in the output. No production path — see lib/export-base44.mjs.
 */
import {
  parseArgs, assertNotProduction, requireBase44Creds, base44Client, pullAll,
  pickAll, summarize, writeExport,
} from './lib/export-base44.mjs';

const args = parseArgs(process.argv.slice(2));
const out = args.out || 'staging-social.json';
const dryRun = Boolean(args['dry-run']);

assertNotProduction();
const creds = requireBase44Creds();

// Supersets of what `lib/follows.mjs` / `lib/reviews.mjs` read, plus system +
// denormalised fields (`user_name` is re-derived on read via profiles_public).
const FOLLOW_KEEP = [
  'id', 'created_date', 'updated_date',
  'follower_id', 'target_type', 'target_id',
];
const REVIEW_KEEP = [
  'id', 'created_date', 'updated_date',
  'user_id', 'user_name', 'venue_id', 'rating', 'text', 'status',
];

const base44 = await base44Client(creds);
const [followsRaw, reviewsRaw] = await Promise.all([
  pullAll(base44, 'Follow', '-created_date'),
  pullAll(base44, 'Review', '-created_date'),
]);

const data = {
  follows: pickAll(followsRaw, FOLLOW_KEEP),
  reviews: pickAll(reviewsRaw, REVIEW_KEEP),
};

writeExport(out, data, {
  dryRun,
  summaries: [
    summarize('follows', data.follows, ['follower_id', 'target_type', 'target_id']),
    summarize('reviews', data.reviews, ['user_id', 'venue_id', 'rating']),
  ],
});
