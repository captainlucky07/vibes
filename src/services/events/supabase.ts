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
 * STEP 9 UPDATE — EventArtist (`listEventArtists` / `createEventArtist` /
 * `respondEventArtist`) is now native Supabase against `public.event_artists`
 * (the artists domain migrated in Step 9, so `artist_id` resolves). The artist
 * side of a booking goes through the `respondEventArtist` Edge Function — RLS
 * `event_artists_update` is `requested_by = auth.uid() OR is_admin()`, so the
 * artist (who is not `requested_by`) cannot confirm/decline with a direct write.
 *
 * STILL DELEGATED TO BASE44:
 *   - CommunityEvent (`listCommunityEvents` / `createCommunityEvent` /
 *     `updateCommunityEvent`) — Base44 `CommunityEvent` carries `event_type`,
 *     `privacy`, `rules`, `lat`, `lng` and a moderation `status`
 *     (active|flagged|removed) with NO `public.events` column. Merging it into
 *     `events(kind='community')` would silently drop those and break
 *     `CommunityEvents.jsx` (`e.event_type.replace(...)`).
 * Delegated via a lazy `import('./base44')` so the Base44 SDK client only
 * initialises if one of those functions is actually called.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import { toPublicUrl, toPublicUrlList, toStoragePath, toStoragePathList } from '../storage/supabase';
import type * as Base44 from './base44';
import {
  type EventRecord, type EventArtistLink, type CommunityEventRecord,
  type RespondEventArtistAction, EVENT_WRITE_FIELDS,
} from './types';

/* -------------------------------------------------------------------------- */
/*  CommunityEvent — still delegated to Base44 (schema gap, see header)        */
/* -------------------------------------------------------------------------- */
const base44 = (): Promise<typeof Base44> => import('./base44');

export const listCommunityEvents = (p: ListParams = {}): Promise<CommunityEventRecord[]> =>
  base44().then((m) => m.listCommunityEvents(p));
export const createCommunityEvent = (d: Partial<CommunityEventRecord>): Promise<CommunityEventRecord> =>
  base44().then((m) => m.createCommunityEvent(d));
export const updateCommunityEvent = (
  id: string, d: Partial<CommunityEventRecord>,
): Promise<CommunityEventRecord> => base44().then((m) => m.updateCommunityEvent(id, d));

/* -------------------------------------------------------------------------- */
/*  EventArtist lineup — native Supabase (Step 9)                              */
/* -------------------------------------------------------------------------- */

// public.ea_billing — Base44 `EventArtist.role` is free text ('performer'); the
// column is a constrained billing enum with a sensible default. The app only
// ever sends 'performer' and never displays `role`, so an unrecognised value
// takes the schema default; a recognised billing word is kept.
const EA_BILLING = new Set(['headliner', 'co_headliner', 'support', 'guest']);
// public.ea_status
const EA_STATUS = new Set(['pending', 'confirmed', 'declined', 'withdrawn']);
const EA_SELECT = '*, artists(stage_name)';

/** Row (+ embedded `artists(stage_name)`) → the Base44 `EventArtist` shape. */
function toEventArtist(row: Record<string, unknown> | null): EventArtistLink {
  const r = row ?? {};
  const artist = r.artists as { stage_name?: string } | null | undefined;
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    artist_name: artist?.stage_name ?? (r.artist_name as string | undefined),
    // the app treats `role` as opaque; surface the billing value under it
    role: (r.billing as string | undefined) ?? (r.role as string | undefined),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.artists;
  return out as EventArtistLink;
}

async function eaSessionUserId(): Promise<string> {
  const { data, error } = await getSupabase().auth.getUser();
  if (error || !data.user?.id) throw new Error('Not signed in');
  return data.user.id;
}

export async function listEventArtists(params: ListParams = {}): Promise<EventArtistLink[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('event_artists').select(EA_SELECT);
  for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
    q = q.eq(k, v as never);
  }
  if (sort) {
    const desc = sort.startsWith('-');
    const raw = desc ? sort.slice(1) : sort;
    const col = raw === 'created_date' ? 'created_at' : raw;
    q = q.order(col, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toEventArtist);
}

/**
 * Direct RLS'd INSERT. `event_artists_insert` requires
 * `requested_by = auth.uid()` AND (owns the venue OR is the event's promoter),
 * so the provider stamps `requested_by` from the session and RLS decides.
 */
export async function createEventArtist(data: Partial<EventArtistLink>): Promise<EventArtistLink> {
  const d = data as Record<string, unknown>;
  const row: Record<string, unknown> = {
    event_id: d.event_id,
    artist_id: d.artist_id,
    requested_by: await eaSessionUserId(),
  };
  if (typeof d.status === 'string' && EA_STATUS.has(d.status)) row.status = d.status;
  if (typeof d.role === 'string' && EA_BILLING.has(d.role)) row.billing = d.role;
  if (typeof d.requested_at === 'string') row.requested_at = d.requested_at;

  const { data: created, error } = await getSupabase()
    .from('event_artists').insert(row).select(EA_SELECT).single();
  if (error) {
    if (/row-level security/i.test(error.message)) {
      throw new Error('createEventArtist: not permitted (venue owner or the event promoter only)');
    }
    throw error;
  }
  return toEventArtist(created);
}

/**
 * The artist confirms / declines. RLS blocks the artist from updating the row
 * directly (they are not `requested_by`), so this goes through the
 * `respondEventArtist` Edge Function (verified caller owns the artist profile).
 */
export async function respondEventArtist(
  args: { eventArtistId: string; action: RespondEventArtistAction },
): Promise<{ event_artist: EventArtistLink }> {
  const { data: res, error } = await getSupabase()
    .functions.invoke<{ event_artist?: unknown; error?: string }>('respondEventArtist', {
      body: { event_artist_id: args.eventArtistId, action: args.action },
    });
  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.json();
        if (parsed && typeof parsed.error === 'string') message = parsed.error;
      } catch { /* keep transport message */ }
    }
    throw new Error(message);
  }
  if (res && typeof res.error === 'string') throw new Error(res.error);
  if (!res || !res.event_artist) throw new Error('respondEventArtist: unexpected response');
  return { event_artist: toEventArtist(res.event_artist as Record<string, unknown>) };
}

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
    flyer_url: toPublicUrl(r.flyer_path) ?? toPublicUrl(r.flyer_url),
    photos: toPublicUrlList(r.photos) ?? (r.photos as string[] | undefined),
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
    const col = ALIAS[k] ?? k;
    out[col] = col === 'photos'
      ? toStoragePathList(v)
      : col === 'flyer_path' ? toStoragePath(v) : v;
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
