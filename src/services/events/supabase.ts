/**
 * Supabase provider for the Events domain (Phase 1 Step 8). Selected only when
 * `VITE_BACKEND_events=supabase` (staging). Production keeps the flag unset and
 * stays on Base44.
 *
 * Security model — relied on, never weakened:
 *   - `events_select` (0017): `publication_status = 'published'` OR moderator OR
 *     `owns_venue(venue_id)` OR `promoter_id = auth.uid()` OR
 *     `host_user_id = auth.uid()`. Non-published events are invisible to normal
 *     users — the client never has to filter drafts out.
 *   - `events_insert` (0017): venue owner OR self-as-promoter OR
 *     (community + self-as-host). Direct client INSERT is fine — RLS is the gate.
 *   - `events_update` (0017): moderator OR venue owner OR promoter OR host, plus
 *     `guard_events` (0015) blocks `featured` for a non-privileged writer.
 *   - venue ids come from the already-migrated Venues domain (Step 7).
 *
 * STEP 8 DOES NOT MIGRATE:
 *   - EventArtist (`listEventArtists` / `createEventArtist` / `respondEventArtist`)
 *     — `public.event_artists.artist_id` REFERENCES `public.artists`, and the
 *     artists domain is still Base44 (no Supabase artist rows to link to).
 *   - CommunityEvent (`listCommunityEvents` / `createCommunityEvent` /
 *     `updateCommunityEvent`) — Base44 `CommunityEvent` carries `event_type`,
 *     `privacy`, `rules`, `lat`, `lng` and a moderation `status`
 *     (active|flagged|removed) with NO `public.events` column. Merging it into
 *     `events(kind='community')` would silently drop those and break
 *     `CommunityEvents.jsx` (`e.event_type.replace(...)`).
 * Both are delegated to `./base44` below so the seam stays intact for a later step.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import type * as Base44 from './base44';
import {
  type EventRecord, type EventArtistLink, type CommunityEventRecord,
  type RespondEventArtistAction, EVENT_WRITE_FIELDS,
} from './types';

/* -------------------------------------------------------------------------- */
/*  EventArtist + CommunityEvent — delegated to Base44 (still Base44 in Step 8) */
/*  Lazy `import('./base44')` so the Base44 SDK client only initialises if a    */
/*  delegated function is actually called (it never is on the venue-Event path).*/
/* -------------------------------------------------------------------------- */
const base44 = (): Promise<typeof Base44> => import('./base44');

export const listEventArtists = (p: ListParams = {}): Promise<EventArtistLink[]> =>
  base44().then((m) => m.listEventArtists(p));
export const createEventArtist = (d: Partial<EventArtistLink>): Promise<EventArtistLink> =>
  base44().then((m) => m.createEventArtist(d));
export const respondEventArtist = (
  a: { eventArtistId: string; action: RespondEventArtistAction },
): Promise<{ event_artist: EventArtistLink }> => base44().then((m) => m.respondEventArtist(a));
export const listCommunityEvents = (p: ListParams = {}): Promise<CommunityEventRecord[]> =>
  base44().then((m) => m.listCommunityEvents(p));
export const createCommunityEvent = (d: Partial<CommunityEventRecord>): Promise<CommunityEventRecord> =>
  base44().then((m) => m.createCommunityEvent(d));
export const updateCommunityEvent = (
  id: string, d: Partial<CommunityEventRecord>,
): Promise<CommunityEventRecord> => base44().then((m) => m.updateCommunityEvent(id, d));

const ALIAS: Record<string, string> = {
  start_time: 'start_at',
  end_time: 'end_at',
  flyer_url: 'flyer_path',
};

const SELECT = '*, venues(name)';

/** Normalise a timestamptz to the `…Z` ISO form Base44 emits (same instant). */
function iso(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : v;
}

/** Row (+ embedded `venues(name)`) → the Base44 `Event` shape components read. */
function toAppShape(row: Record<string, unknown> | null): EventRecord {
  const r = row ?? {};
  const venue = r.venues as { name?: string } | null | undefined;
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    start_time: iso(r.start_at) ?? iso(r.start_time),
    end_time: iso(r.end_at) ?? iso(r.end_time),
    flyer_url: (r.flyer_path as string | undefined) ?? (r.flyer_url as string | undefined),
    created_date: iso(r.created_at) ?? iso(r.created_date),
    venue_name: venue?.name ?? (r.venue_name as string | undefined),
  };
  delete out.venues;
  return out as EventRecord;
}

function whitelist(patch: Partial<EventRecord>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (!(EVENT_WRITE_FIELDS as readonly string[]).includes(k)) continue;
    out[ALIAS[k] ?? k] = v;
  }
  return out;
}

export async function listEvents(params: ListParams = {}): Promise<EventRecord[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('events').select(SELECT).is('deleted_at', null);

  for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
    q = q.eq(ALIAS[k] ?? k, v as never);
  }
  if (sort) {
    const desc = sort.startsWith('-');
    const raw = desc ? sort.slice(1) : sort;
    const col = raw === 'start_time' ? 'start_at' : raw === 'created_date' ? 'created_at' : raw;
    q = q.order(col, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toAppShape);
}

export async function getEvent(id: string): Promise<EventRecord> {
  const { data, error } = await getSupabase()
    .from('events').select(SELECT).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Event not found');
  return toAppShape(data);
}

/**
 * Direct RLS'd INSERT. `kind` is derived from the payload (`venue_id` → 'venue',
 * else `host_user_id` → 'community'); `featured` / counters / `status` / `id`
 * are dropped. `events_insert` decides whether the caller may create it.
 */
export async function createEvent(data: Partial<EventRecord>): Promise<EventRecord> {
  const row = whitelist(data);
  // creation never sets these — they are server-owned / derived
  delete row.featured;
  delete row.views;
  delete row.saves;
  delete row.shares;
  row.kind = data.venue_id ? 'venue' : data.host_user_id ? 'community' : 'venue';

  const { data: created, error } = await getSupabase()
    .from('events').insert(row).select(SELECT).single();
  if (error) throw error;
  return toAppShape(created);
}

/**
 * Direct RLS'd UPDATE. Succeeds for a moderator / the venue's business owner /
 * the promoter / the host. `guard_events` rejects a `featured` change from a
 * non-privileged writer (admin tooling passes). A non-owner sees 0 rows.
 */
export async function updateEvent(id: string, patch: Partial<EventRecord>): Promise<EventRecord> {
  const row = whitelist(patch);
  if (Object.keys(row).length === 0) throw new Error('updateEvent: no permitted fields in the patch');

  const { data, error } = await getSupabase()
    .from('events').update(row).eq('id', id).select(SELECT).maybeSingle();
  if (error) {
    if (/server-controlled/i.test(error.message)) throw new Error(`updateEvent: ${error.message}`);
    throw error;
  }
  if (!data) throw new Error('updateEvent: not permitted (venue owner / promoter / host / moderator only)');
  return toAppShape(data);
}
