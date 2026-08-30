/**
 * Event-domain objects.
 *
 * The runtime shape components read is the Base44 `Event` / `EventArtist` /
 * `CommunityEvent` entity (snake_case: `start_time`, `flyer_url`, `venue_id`,
 * `created_date`, …). The Supabase provider (`events/supabase.ts`, Phase 1
 * Step 8) maps real `public.events` rows into this exact shape so no component
 * changes:
 *   - column `start_at`  → `start_time`      column `end_at`   → `end_time`
 *   - column `flyer_path` → `flyer_url`
 *   - column `created_at` → `created_date`
 *   - `venue_name` — not a column; the provider embeds `venues(name)`
 *
 * Ownership (blueprint fix #5): a `public.events` row is either
 *   kind='venue'      → `venue_id` set  (managed by the venue's business owner)
 *   kind='community'  → `host_user_id` set
 * plus an optional `promoter_id`. Base44 `Event.venue_id` is required; Base44
 * `CommunityEvent.creator_id` → `events.host_user_id`.
 *
 * Server-controlled: `featured` (guard_events 0015 — only a privileged writer /
 * admin may change it). `publication_status` is author-controlled (draft →
 * published …), not guarded, but RLS `events_select` hides non-published events
 * from everyone except the venue owner / promoter / host / moderator.
 *
 * STEP 8 SCOPE: only the venue `Event` moves to Supabase. `EventArtist` and
 * `CommunityEvent` stay on Base44 (the provider delegates them) — see
 * `events/supabase.ts` for the exact blockers (artists domain not migrated;
 * CommunityEvent fields `event_type` / `privacy` / `rules` / `lat` / `lng` /
 * moderation-`status` have no `public.events` column).
 */
export interface EventRecord {
  id: string;
  title: string;
  description?: string;
  /** app reads `start_time`; the column is `start_at` (ISO, absolute instant) */
  start_time?: string;
  start_at?: string;
  /** app reads `end_time`; the column is `end_at` */
  end_time?: string;
  end_at?: string;
  /** the owning venue (kind='venue') */
  venue_id?: string;
  /** denormalised — provider embeds `venues(name)` */
  venue_name?: string;
  promoter_id?: string;
  host_user_id?: string;
  kind?: string;
  publication_status?: string;
  /** legacy Base44 field (scheduled|live|ended|cancelled) — no Supabase column; derived via tonight.js */
  status?: string;
  music_genre?: string;
  category?: string;
  age_restriction?: string;
  capacity?: number;
  hosts?: string;
  contact_info?: string;
  location_text?: string;
  /** app reads `flyer_url`; the column is `flyer_path` */
  flyer_url?: string;
  flyer_path?: string;
  photos?: string[];
  has_tickets?: boolean;
  has_tables?: boolean;
  ticket_info?: string;
  table_info?: string;
  price_from?: number;
  /** engagement counters — plain columns today */
  views?: number;
  saves?: number;
  shares?: number;
  /** server-controlled (guard_events) */
  featured?: boolean;
  /** Base44 emits `created_date`; Supabase column is `created_at` */
  created_date?: string;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
  [k: string]: unknown;
}

export interface EventArtistLink {
  id: string;
  event_id: string;
  artist_id: string;
  artist_name?: string;
  status?: string;
  role?: string;
  requested_at?: string;
  responded_at?: string;
  [k: string]: unknown;
}

export interface CommunityEventRecord {
  id: string;
  title: string;
  start_time?: string;
  status?: string;
  created_date?: string;
  [k: string]: unknown;
}

export type RespondEventArtistAction = 'confirm' | 'decline';

/** `public.event_kind`. */
export const EVENT_KINDS = ['venue', 'community'] as const;

/** `public.publication_status`. Base44 has no `'unpublished'`; the rest map 1:1. */
export const PUBLICATION_STATUSES = [
  'draft', 'published', 'unpublished', 'cancelled', 'completed',
] as const;

/**
 * Input keys the provider forwards to a `public.events` INSERT / UPDATE (after
 * aliasing `start_time`/`end_time`/`flyer_url`). `featured` is forwarded on
 * purpose — the admin tooling sets it and `guard_events` rejects a non-privileged
 * writer. Everything not listed (`id`, `venue_name`, `status`, `created_*`,
 * `updated_*`, `deleted_*`, `kind`) is dropped before the write.
 */
export const EVENT_WRITE_FIELDS = [
  'title', 'description', 'venue_id', 'promoter_id', 'host_user_id',
  'start_time', 'end_time', 'music_genre', 'category', 'age_restriction',
  'capacity', 'hosts', 'contact_info', 'location_text', 'flyer_url', 'photos',
  'has_tickets', 'has_tables', 'ticket_info', 'table_info', 'price_from',
  'publication_status', 'featured', 'views', 'saves', 'shares',
] as const;
