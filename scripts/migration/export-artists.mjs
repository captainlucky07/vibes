#!/usr/bin/env node
/**
 * Phase 1 Step 9 / 22 — Base44 artists-domain EXPORT (staging migration input).
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-artists.mjs --out staging-artists.json [--dry-run]
 *
 * Source      : Base44 `Artist`, `PromoterProfile`, `StaffProfile`, `EventArtist`.
 * Destination : `public.artists` / `public.promoter_profiles` /
 *               `public.staff_profiles` / `public.event_artists`, via
 *               `migrate-artists.mjs --file` — which resolves `user_id` /
 *               `venue_id` / `event_id` / `artist_id` (skips, never fabricates,
 *               on an unresolved FK), enforces `unique(user_id)` /
 *               `unique(event_id,artist_id)` newest-first, folds
 *               `account_status` into `verification_status`, and is idempotent.
 *
 * Output shape: { "artists": [...], "promoters": [...], "staff": [...],
 *                 "eventArtists": [...] }
 *
 * No secrets in the output. No production path — see lib/export-base44.mjs.
 */
import {
  parseArgs, assertNotProduction, requireBase44Creds, base44Client, pullAll,
  pickAll, summarize, writeExport,
} from './lib/export-base44.mjs';

const args = parseArgs(process.argv.slice(2));
const out = args.out || 'staging-artists.json';
const dryRun = Boolean(args['dry-run']);

assertNotProduction();
const creds = requireBase44Creds();

// Each KEEP is a superset of what the matching mapper in `lib/artists.mjs` reads,
// plus Base44 system fields and denormalised fields the engine drops.
const ARTIST_KEEP = [
  'id', 'created_date', 'updated_date', 'user_id',
  'stage_name', 'real_name', 'bio', 'city', 'genres',
  'photo_url', 'cover_url', 'social_links', 'sample_links',
  'verified', 'verification_type', 'verification_status', 'admin_feedback',
  'account_status', 'follower_count',
];
const PROMOTER_KEEP = [
  'id', 'created_date', 'updated_date', 'user_id', 'user_name',
  'organization_name', 'bio', 'city', 'contact_email', 'contact_phone',
  'website', 'social_links', 'photo_url',
  'verified', 'verification_status', 'admin_feedback',
];
const STAFF_KEEP = [
  'id', 'created_date', 'updated_date', 'user_id', 'user_name',
  'full_name', 'bio', 'experience_years', 'specialties', 'city', 'photo_url',
  'venue_id', 'venue_name', 'association_status', 'approved_by', 'approved_at',
  'verified', 'verification_status', 'admin_feedback',
];
const EVENT_ARTIST_KEEP = [
  'id', 'created_date', 'updated_date', 'created_by_id',
  'event_id', 'artist_id', 'artist_name', 'status', 'role',
  'requested_at', 'responded_at', 'requested_by',
];

const base44 = await base44Client(creds);
const [artistsRaw, promotersRaw, staffRaw, eventArtistsRaw] = await Promise.all([
  pullAll(base44, 'Artist', '-created_date'),
  pullAll(base44, 'PromoterProfile', '-created_date'),
  pullAll(base44, 'StaffProfile', '-created_date'),
  pullAll(base44, 'EventArtist', '-created_date'),
]);

const data = {
  artists: pickAll(artistsRaw, ARTIST_KEEP),
  promoters: pickAll(promotersRaw, PROMOTER_KEEP),
  staff: pickAll(staffRaw, STAFF_KEEP),
  eventArtists: pickAll(eventArtistsRaw, EVENT_ARTIST_KEEP),
};

writeExport(out, data, {
  dryRun,
  summaries: [
    summarize('artists', data.artists, ['stage_name', 'user_id']),
    summarize('promoters', data.promoters, ['organization_name', 'user_id']),
    summarize('staff', data.staff, ['full_name', 'user_id']),
    summarize('eventArtists', data.eventArtists, ['event_id', 'artist_id']),
  ],
});
