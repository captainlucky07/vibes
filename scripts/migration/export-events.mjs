#!/usr/bin/env node
/**
 * Phase 1 Step 8 / 22 — Base44 `Event` EXPORT (staging migration input).
 *
 *   BASE44_APP_ID=<id> BASE44_ADMIN_TOKEN=<admin session token> \
 *     node scripts/migration/export-events.mjs --out staging-events.json [--dry-run]
 *
 * Source      : Base44 `Event` entity (venue events). `CommunityEvent` is a
 *               SEPARATE entity that stays on Base44 — not exported here.
 * Destination : `public.events` (kind='venue'), via `migrate-events.mjs --file` —
 *               which resolves `venue_id` to a migrated venue (skips, never
 *               fabricates, if the venue is not migrated), `promoter_id` to a
 *               Step-5 auth id, maps `start_time`→`start_at`, folds a legacy
 *               `status:'cancelled'` into `publication_status`, preserves a UUID
 *               `id`, and is idempotent. `event_artists` are exported by
 *               `export-artists.mjs`, not here.
 *
 * No secrets in the output. No production path — see lib/export-base44.mjs.
 */
import {
  parseArgs, assertNotProduction, requireBase44Creds, base44Client, pullAll,
  pickAll, summarize, writeExport,
} from './lib/export-base44.mjs';

const args = parseArgs(process.argv.slice(2));
const out = args.out || 'staging-events.json';
const dryRun = Boolean(args['dry-run']);

assertNotProduction();
const creds = requireBase44Creds();

// Superset of every field `lib/events.mjs::mapEventRow` reads, plus Base44
// system fields and the denormalised `venue_name` (dropped by the engine).
const KEEP = [
  'id', 'created_date', 'updated_date',
  'title', 'venue_id', 'venue_name', 'promoter_id',
  'start_time', 'end_time', 'flyer_url', 'photos', 'description',
  'music_genre', 'category', 'age_restriction', 'capacity', 'hosts',
  'contact_info', 'location_text', 'status', 'publication_status',
  'ticket_info', 'table_info', 'has_tickets', 'has_tables', 'price_from',
  'views', 'saves', 'shares', 'featured',
];

const base44 = await base44Client(creds);
const events = pickAll(await pullAll(base44, 'Event', '-created_date'), KEEP);

writeExport(out, events, {
  dryRun,
  summaries: [summarize('events', events, ['title', 'venue_id', 'start_time'])],
});
