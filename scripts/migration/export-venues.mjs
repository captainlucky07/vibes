#!/usr/bin/env node
/**
 * Phase 1 Step 7 / 22 — Base44 `Venue` EXPORT (staging migration input).
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-venues.mjs --out staging-venues.json [--dry-run]
 *
 * Source      : Base44 `Venue` entity (all rows).
 * Destination : `public.venues` (+ synthesized `businesses` / `business_members`),
 *               via `migrate-venues.mjs --file` — which resolves `owner_id` to the
 *               Step-5 `auth.users` id, preserves a UUID `id`, and is idempotent.
 * This exporter does NOT resolve foreign keys or transform values (the migrate
 * step owns that). Denormalised fields are kept for a faithful record; the
 * migrate engine drops what it does not need.
 *
 * No secrets in the output. No production path — see lib/export-base44.mjs.
 */
import {
  parseArgs, assertNotProduction, requireBase44Creds, base44Client, pullAll,
  pickAll, summarize, writeExport,
} from './lib/export-base44.mjs';

const args = parseArgs(process.argv.slice(2));
const out = args.out || 'staging-venues.json';
const dryRun = Boolean(args['dry-run']);

assertNotProduction();
const creds = requireBase44Creds();

// Superset of every field `lib/venues.mjs::mapVenueRow` reads, plus Base44
// system fields and unused columns (`videos`, `vibe_level`) for a faithful record.
const KEEP = [
  'id', 'created_date', 'updated_date', 'owner_id',
  'name', 'type', 'city', 'address', 'lat', 'lng', 'timezone', 'description',
  'logo_url', 'cover_url', 'photos', 'videos', 'music_genres', 'hours',
  'phone', 'email', 'social_links',
  'vibe_score', 'vibe_level', 'follower_count',
  'verified', 'verification_type', 'featured', 'subscription_tier',
];

const base44 = await base44Client(creds);
const venues = pickAll(await pullAll(base44, 'Venue', '-created_date'), KEEP);

writeExport(out, venues, {
  dryRun,
  summaries: [summarize('venues', venues, ['name', 'city', 'owner_id'])],
});
