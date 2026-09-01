/**
 * Phase 1 Step 16 — BOOKINGS-domain migration.
 *
 * Prereqs: Step 5 (users), Step 7 (venues), Step 8 (events), Step 9 (staff).
 *
 * Base44 `Booking` → `public.bookings` (0011). Close to 1:1:
 *   - `venue_id`  -> resolved against migrated venues. NOT NULL + `on delete
 *     restrict`, so an unresolved venue -> `skipped(venue-unresolved)`, reported.
 *     NEVER a fabricated venue.
 *   - `date`      -> `booking_date` (NOT NULL). Missing -> `skipped(missing-date)`.
 *   - `time`      -> `booking_time`, normalised `HH:MM:SS` -> `HH:MM`.
 *   - `event_id`  -> migrated event, else null + note (`on delete set null`).
 *   - `preferred_staff_id` -> migrated staff_profile, else null + note.
 *   - `created_by_id` (the Base44 record creator) -> `customer_id`, else null.
 *     Base44's read RLS grants `created_by_id`; mirroring it as `customer_id`
 *     keeps that user's read access under `bookings_select` (customer_id =
 *     auth.uid()). The venue owner keeps access independently via `owns_venue`.
 *   - `venue_name` / `event_name` / `venue_owner_id` are DROPPED — no Supabase
 *     column, no live consumer (the provider re-derives name via embeds).
 *   - `reference` (NOT NULL, unique) -> kept; generated when absent; on a unique
 *     collision the engine regenerates and retries.
 *   - `created_date` -> `created_at` preserved on INSERT.
 *
 * PURE mapping below; the engine takes an admin client. Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const BOOKING_MIGRATION_VERSION = 'phase1-step16-bookings-v1';

const STATUS = new Set(['pending', 'confirmed', 'declined', 'cancelled', 'completed', 'no_show']);

/** `public.bookings` columns this migration compares/owns (FK cols / id / timestamps excluded). */
export const BOOKING_COLUMNS = [
  'customer_name', 'customer_phone', 'customer_email', 'booking_date', 'booking_time',
  'package_name', 'guests', 'preferred_staff_name', 'status', 'reference', 'notes',
];

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function intPos(v) { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n > 0 ? n : 1; }
/** Canonical `HH:MM:SS` for the `time` column (so an idempotent re-read matches). */
function normalizeTime(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?/.exec(v.trim());
  return m ? `${m[1]}:${m[2]}:${m[3] ?? '00'}` : null;
}
function normalizeDate(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v !== 'string' || !v.trim()) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v.trim());
  return m ? m[1] : null;
}
function instant(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
export function instantEq(a, b) {
  const x = a == null || a === '' ? null : Date.parse(a);
  const y = b == null || b === '' ? null : Date.parse(b);
  return x === y;
}

/** A deterministic migration reference when Base44 has none. */
export function generateReference(seed) {
  const s = String(seed ?? Math.random());
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
  }
  const hex = (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  return `VB-MIG-${hex.slice(0, 10).toUpperCase()}`;
}

/** Map one Base44 `Booking` record → the Supabase column values. Pure. */
export function mapBookingRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const venueLegacyId = src?.venue_id != null ? String(src.venue_id) : null;
  if (!venueLegacyId) return { ok: false, reason: 'missing-venue', legacyId };

  const bookingDate = normalizeDate(src?.date ?? src?.booking_date);
  if (!bookingDate) return { ok: false, reason: 'missing-date', legacyId };

  const keepUuid = isUuid(legacyId);
  const createdAt = instant(src?.created_date ?? src?.created_at);

  const row = {
    customer_name: str(src?.customer_name) ?? 'Walk-in',
    customer_phone: str(src?.customer_phone),
    customer_email: str(src?.customer_email),
    booking_date: bookingDate,
    booking_time: normalizeTime(src?.time ?? src?.booking_time),
    package_name: str(src?.package_name),
    guests: intPos(src?.guests),
    preferred_staff_name: str(src?.preferred_staff_name),
    status: STATUS.has(src?.status) ? src.status : 'pending',
    reference: str(src?.reference), // engine fills a generated one when null
    notes: str(src?.notes),
  };

  return {
    ok: true,
    legacyId,
    keepUuid,
    rowId: keepUuid ? legacyId.toLowerCase() : null,
    venueLegacyId,
    eventLegacyId: src?.event_id != null ? String(src.event_id) : null,
    staffLegacyId: src?.preferred_staff_id != null ? String(src.preferred_staff_id) : null,
    creatorLegacyId: src?.created_by_id != null ? String(src.created_by_id)
      : (src?.venue_owner_id != null ? String(src.venue_owner_id) : null),
    createdAt: createdAt,
    createdMs: createdAt ? Date.parse(createdAt) : 0,
    row,
  };
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapBookingRow(...) result (ok:true)
 * @param {{ apply:boolean, venueIds:Set, eventIds:Set, staffIds:Set, authIdIndex:Map }} opts
 */
export async function migrateBookingOne(admin, plan, { apply, venueIds, eventIds, staffIds, authIdIndex }) {
  const notes = [];

  const venueId = venueIds.has(String(plan.venueLegacyId).toLowerCase())
    ? String(plan.venueLegacyId).toLowerCase() : null;
  if (!venueId) {
    return {
      kind: 'booking', legacyId: plan.legacyId, rowId: null, action: 'skipped(venue-unresolved)',
      changed: [], notes: [`venue ${plan.venueLegacyId} not migrated (run Step 7) — booking NOT created`],
    };
  }

  let eventId = null;
  if (plan.eventLegacyId) {
    eventId = eventIds.has(String(plan.eventLegacyId).toLowerCase())
      ? String(plan.eventLegacyId).toLowerCase() : null;
    if (!eventId) notes.push(`event ${plan.eventLegacyId} not migrated — event_id null`);
  }

  let staffId = null;
  if (plan.staffLegacyId) {
    staffId = staffIds.has(String(plan.staffLegacyId).toLowerCase())
      ? String(plan.staffLegacyId).toLowerCase() : null;
    if (!staffId) notes.push(`staff ${plan.staffLegacyId} not migrated — preferred_staff_id null`);
  }

  let customerId = null;
  if (plan.creatorLegacyId) {
    customerId = authIdIndex.get(String(plan.creatorLegacyId).toLowerCase()) ?? null;
    if (!customerId) notes.push(`creator ${plan.creatorLegacyId} unresolved — customer_id null`);
  }

  let reference = plan.row.reference;
  if (!reference) {
    reference = generateReference(plan.legacyId ?? `${venueId}:${plan.row.booking_date}:${plan.row.customer_name}`);
    notes.push(`no Base44 reference — generated ${reference}`);
  }

  const target = {
    ...plan.row,
    reference,
    venue_id: venueId,
    event_id: eventId,
    preferred_staff_id: staffId,
    customer_id: customerId,
  };
  const cols = [...BOOKING_COLUMNS, 'event_id', 'preferred_staff_id', 'customer_id'];

  // locate an existing row.
  //   - preserved UUID → the only identity that matters; not found → a NEW row.
  //   - non-UUID legacy id → best-effort match on (venue, reference).
  let existing = null;
  if (plan.rowId) {
    const { data, error } = await admin.from('bookings').select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`bookings.select(${plan.rowId}): ${error.message}`);
    existing = data;
  } else if (plan.row.reference) {
    const { data, error } = await admin.from('bookings').select('*')
      .eq('venue_id', venueId).eq('reference', reference).limit(1).maybeSingle();
    if (error) throw new Error(`bookings.select(${venueId}, ${reference}): ${error.message}`);
    existing = data;
    if (existing) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on (venue, reference)`);
  }

  // normalise the DB's date/time representation so an idempotent re-run matches
  const dbValue = (k) => {
    if (!existing) return undefined;
    if (k === 'booking_date') return normalizeDate(existing[k]);
    if (k === 'booking_time') return normalizeTime(existing[k] == null ? null : String(existing[k]));
    return existing[k];
  };
  const changed = existing ? cols.filter((k) => !sameValue(dbValue(k), target[k])) : cols.slice();

  if (existing && plan.createdAt && !instantEq(existing.created_at, plan.createdAt)) {
    notes.push(`created_at drift: db ${existing.created_at} vs export ${plan.createdAt} (left as-is)`);
  }

  let rowId = existing?.id ?? plan.rowId ?? null;
  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { ...target };
      if (plan.rowId) insert.id = plan.rowId;
      if (plan.createdAt) insert.created_at = plan.createdAt;

      let res = await admin.from('bookings').insert(insert).select('id').single();
      let tries = 0;
      while (res.error && tries < 3
        && (res.error.code === '23505' || /duplicate key value|unique/i.test(res.error.message ?? ''))
        && /reference/i.test(res.error.message ?? '')) {
        tries += 1;
        const regenerated = generateReference(`${reference}:${tries}:${Math.random()}`);
        notes.push(`reference ${insert.reference} collided — regenerated ${regenerated}`);
        insert.reference = regenerated;
        target.reference = regenerated;
        res = await admin.from('bookings').insert(insert).select('id').single();
      }
      if (res.error) throw new Error(`bookings.insert(${plan.legacyId}): ${res.error.message}`);
      rowId = res.data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from('bookings').update(patch).eq('id', existing.id);
      if (error) throw new Error(`bookings.update(${existing.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }

  return {
    kind: 'booking', legacyId: plan.legacyId, rowId, action, changed,
    venueId, eventId, staffId, customerId, reference: target.reference, notes,
  };
}

/** Pre-flight. No side effects. */
export function analyzeBookings(list, ctx = {}) {
  const rows = Array.isArray(list) ? list : [];
  const unmappable = [];
  const remapped = [];
  const missingVenue = [];
  const missingEvent = [];
  const missingStaff = [];
  const byId = new Map();
  const byRef = new Map();
  let mappable = 0;

  for (const src of rows) {
    const m = mapBookingRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
    if (m.row.reference) byRef.set(m.row.reference, (byRef.get(m.row.reference) ?? 0) + 1);
    if (ctx.venueIds && !ctx.venueIds.has(String(m.venueLegacyId).toLowerCase())) {
      missingVenue.push({ legacyId: m.legacyId, venueLegacyId: m.venueLegacyId });
    }
    if (ctx.eventIds && m.eventLegacyId && !ctx.eventIds.has(String(m.eventLegacyId).toLowerCase())) {
      missingEvent.push({ legacyId: m.legacyId, eventLegacyId: m.eventLegacyId });
    }
    if (ctx.staffIds && m.staffLegacyId && !ctx.staffIds.has(String(m.staffLegacyId).toLowerCase())) {
      missingStaff.push({ legacyId: m.legacyId, staffLegacyId: m.staffLegacyId });
    }
  }

  return {
    version: BOOKING_MIGRATION_VERSION,
    count: rows.length,
    mappable,
    unmappable,
    remapped,
    missingVenue,
    missingEvent,
    missingStaff,
    duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
    duplicateRefs: [...byRef.entries()].filter(([, n]) => n > 1).map(([reference, count]) => ({ reference, count })),
  };
}
