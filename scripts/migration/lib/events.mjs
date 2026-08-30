/**
 * Phase 1 Step 8 — EVENTS-domain migration.
 *
 * Migrates the Base44 venue `Event` into `public.events`. It:
 *   - resolves each event's Base44 `venue_id` to the already-migrated Supabase
 *     venue (Step 7 preserved venue UUIDs). An event whose venue did NOT migrate
 *     is `skipped(venue-unresolved)` and reported — NEVER a fake venue.
 *   - resolves `promoter_id` to the Step-5 auth id (or null + a note).
 *   - preserves the Base44 event UUID as `events.id` (generates + reports a
 *     remap otherwise — Base44 ids are v4 UUIDs so this should not fire).
 *   - preserves the exact real-world start/end instant (ISO with offset →
 *     timestamptz). Reconciliation asserts `getTime()` equality.
 *   - preserves the original Base44 `created_date` as `events.created_at` on
 *     INSERT (tonight.js `freshnessBoost` reads it — migrated events must NOT all
 *     look "new"). `updated_at` is trigger-managed, left to default.
 *   - carries the server-controlled `featured` flag faithfully (service role).
 *   - is value-idempotent.
 *
 * NOT migrated by Step 8: `event_artists` (FK → artists, still Base44) and
 * `CommunityEvent` (fields with no `public.events` column). See events/supabase.ts.
 *
 * PURE mapping below; the engine takes an admin client. Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const EVENT_MIGRATION_VERSION = 'phase1-step8-events-v1';

// public.publication_status (Base44 has no 'unpublished'; rest map 1:1)
const PUB_STATUS = new Set(['draft', 'published', 'unpublished', 'cancelled', 'completed']);

/**
 * `public.events` columns this migration owns. Excludes `id` / timestamps /
 * `deleted_at` (server-owned).
 */
export const EVENT_COLUMNS = [
  'title', 'description', 'kind', 'venue_id', 'promoter_id', 'host_user_id',
  'start_at', 'end_at', 'publication_status', 'music_genre', 'category',
  'age_restriction', 'capacity', 'hosts', 'contact_info', 'location_text',
  'flyer_path', 'photos', 'has_tickets', 'has_tables', 'ticket_info',
  'table_info', 'price_from', 'views', 'saves', 'shares', 'featured',
];

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function arr(v) { return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
function intOrNull(v) { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? n : null; }
function intNonNeg(v) { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; }
function numOrNull(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }

/** Parse an ISO instant. Returns { iso, ms } or null. */
function instant(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  return { iso: new Date(ms).toISOString(), ms };
}

/** Map one Base44 Event record → the Supabase event column values. Pure. */
export function mapEventRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const title = str(src?.title);
  const venueLegacyId = src?.venue_id != null ? String(src.venue_id) : null;
  const start = instant(src?.start_time ?? src?.start_at);

  if (!title) return { ok: false, reason: 'missing-title', legacyId, venueLegacyId };
  if (!venueLegacyId) return { ok: false, reason: 'missing-venue', legacyId, venueLegacyId };
  if (!start) return { ok: false, reason: 'missing-or-invalid-start', legacyId, venueLegacyId };

  const end = instant(src?.end_time ?? src?.end_at);
  if (end && end.ms <= start.ms) {
    return { ok: false, reason: 'end-before-start', legacyId, venueLegacyId };
  }

  // publication status: normalise + preserve a legacy `status:'cancelled'`.
  let pub = PUB_STATUS.has(src?.publication_status) ? src.publication_status : 'published';
  if (src?.status === 'cancelled' && pub !== 'cancelled') pub = 'cancelled';

  const keepUuid = isUuid(legacyId);
  const promoterLegacyId = src?.promoter_id != null ? String(src.promoter_id) : null;
  const createdAt = instant(src?.created_date ?? src?.created_at);

  const event = {
    title,
    description: str(src?.description),
    kind: 'venue',
    // venue_id / promoter_id resolved by the engine
    host_user_id: null,
    start_at: start.iso,
    end_at: end ? end.iso : null,
    publication_status: pub,
    music_genre: str(src?.music_genre),
    category: str(src?.category),
    age_restriction: str(src?.age_restriction),
    capacity: intOrNull(src?.capacity),
    hosts: str(src?.hosts),
    contact_info: str(src?.contact_info),
    location_text: str(src?.location_text),
    flyer_path: str(src?.flyer_url) ?? str(src?.flyer_path),
    photos: arr(src?.photos),
    has_tickets: src?.has_tickets === true,
    has_tables: src?.has_tables === true,
    ticket_info: str(src?.ticket_info),
    table_info: str(src?.table_info),
    price_from: numOrNull(src?.price_from),
    views: intNonNeg(src?.views),
    saves: intNonNeg(src?.saves),
    shares: intNonNeg(src?.shares),
    featured: src?.featured === true,
  };

  return {
    ok: true,
    legacyId,
    keepUuid,
    eventId: keepUuid ? legacyId.toLowerCase() : null,
    venueLegacyId,
    promoterLegacyId,
    startMs: start.ms,
    endMs: end ? end.ms : null,
    createdAt: createdAt ? createdAt.iso : null, // insert-only; not in EVENT_COLUMNS
    event,
  };
}

const TIME_COLS = new Set(['start_at', 'end_at']);

/**
 * Column-aware equality: `start_at` / `end_at` compare by absolute instant
 * (Postgres timestamptz round-trips to a different ISO string for the same
 * moment), everything else falls back to `sameValue`.
 */
export function eventFieldEq(col, a, b) {
  if (TIME_COLS.has(col)) {
    const x = a == null || a === '' ? null : Date.parse(a);
    const y = b == null || b === '' ? null : Date.parse(b);
    return x === y;
  }
  return sameValue(a, b);
}

/** Resolve a Base44 venue id → a migrated Supabase venue id, or null. */
export function resolveVenue(venueLegacyId, venueIds) {
  if (!venueLegacyId) return null;
  const id = String(venueLegacyId).toLowerCase();
  return venueIds.has(id) ? id : null;
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapEventRow(...) result (ok:true)
 * @param {{ apply:boolean, venueIds:Set, authIdIndex:Map }} opts
 */
export async function migrateEventOne(admin, plan, { apply, venueIds, authIdIndex }) {
  const notes = [];
  const venueId = resolveVenue(plan.venueLegacyId, venueIds);
  if (!venueId) {
    return {
      legacyId: plan.legacyId, eventId: null, action: 'skipped(venue-unresolved)',
      changed: [], venueId: null, promoterId: null,
      notes: [`venue ${plan.venueLegacyId} was not migrated (run Step 7) — event NOT created`],
    };
  }

  let promoterId = null;
  if (plan.promoterLegacyId) {
    promoterId = authIdIndex.get(String(plan.promoterLegacyId).toLowerCase()) ?? null;
    if (!promoterId) notes.push(`promoter ${plan.promoterLegacyId} not migrated — promoter_id set null`);
  }

  const target = { ...plan.event, venue_id: venueId, promoter_id: promoterId };

  // locate by preserved UUID, else (business, no — events keyed only by id) by (venue, title, start_at)
  let existing = null;
  if (plan.eventId) {
    const { data, error } = await admin.from('events').select('*').eq('id', plan.eventId).maybeSingle();
    if (error) throw new Error(`events.select(${plan.eventId}): ${error.message}`);
    existing = data;
  } else {
    const { data, error } = await admin
      .from('events').select('*')
      .eq('venue_id', venueId).eq('title', plan.event.title).eq('start_at', plan.event.start_at)
      .limit(1).maybeSingle();
    if (error) throw new Error(`events.select(${plan.event.title}): ${error.message}`);
    existing = data;
    notes.push(`legacy id ${plan.legacyId} is not a UUID — keyed on (venue, title, start_at)`);
  }

  const changed = existing
    ? EVENT_COLUMNS.filter((k) => !eventFieldEq(k, existing[k], target[k]))
    : EVENT_COLUMNS.slice();

  // created_at: preserved from the Base44 export, but only ever set on INSERT.
  // A drift on an existing row is reported (below) — never overwritten.
  if (existing && plan.createdAt && !eventFieldEq('start_at', existing.created_at, plan.createdAt)) {
    notes.push(`created_at drift: db ${existing.created_at} vs export ${plan.createdAt} (left as-is)`);
  }

  let eventId = existing?.id ?? plan.eventId ?? null;
  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { ...target };
      if (plan.eventId) insert.id = plan.eventId;
      if (plan.createdAt) insert.created_at = plan.createdAt;
      const { data, error } = await admin.from('events').insert(insert).select('id').single();
      if (error) throw new Error(`events.insert(${plan.event.title}): ${error.message}`);
      eventId = data.id;
      if (!plan.eventId) notes.push(`generated event id ${eventId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from('events').update(patch).eq('id', existing.id);
      if (error) throw new Error(`events.update(${existing.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }

  return { legacyId: plan.legacyId, eventId, action, changed, venueId, promoterId, notes };
}

/** Pre-flight over a whole event export. No side effects. */
export function analyzeEvents(events, { venueIds, authIdIndex } = {}) {
  const list = Array.isArray(events) ? events : [];
  const unmappable = [];
  const remapped = [];
  const missingVenue = [];
  const byId = new Map();
  let mappable = 0;

  for (const src of list) {
    const m = mapEventRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
    if (venueIds && !resolveVenue(m.venueLegacyId, venueIds)) {
      missingVenue.push({ legacyId: m.legacyId, venueLegacyId: m.venueLegacyId });
    }
  }
  void authIdIndex;

  const duplicateIds = [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count }));

  return {
    base44EventCount: list.length,
    mappableEventCount: mappable,
    unmappable,
    remapped,
    missingVenue,
    duplicateIds,
    version: EVENT_MIGRATION_VERSION,
  };
}

/** Every migrated venue id (lower-cased), as a Set. */
export async function loadVenueIds(admin) {
  const ids = new Set();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from('venues').select('id').range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) ids.add(String(r.id).toLowerCase());
    if (!data || data.length < 1000) break;
  }
  return ids;
}
