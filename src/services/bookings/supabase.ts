/**
 * Supabase provider for the Bookings domain (Phase 1 Step 16). Selected only when
 * `VITE_BACKEND_bookings=supabase` (staging). Production keeps the flag unset and
 * stays on Base44; `bookings/base44.ts` is unchanged.
 *
 * Security model — relied on, never weakened (migration 0017):
 *   - `bookings_select` / `bookings_insert` / `bookings_update` =
 *     `is_admin() OR owns_venue(venue_id) OR customer_id = auth.uid()`.
 *     `owns_venue(v)` is true for any `business_member` of the venue's business,
 *     so the venue owner (the only live create path — `BizBookings.jsx`) is
 *     covered directly. No Edge Function is needed.
 *   - `bookings_delete` = admin only.
 *   - `bookings` has no guard trigger and no privileged column — every field the
 *     UI writes is a plain descriptive column.
 * The browser only ever holds the anon key + the user's session. A client
 * `customer_id` is never trusted (it is never sent, and the whitelist omits it).
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import {
  type Booking, BOOKING_STATUSES, BOOKING_CREATE_FIELDS, BOOKING_UPDATE_FIELDS,
} from './types';

/** Embed the venue + event name so the Base44 `venue_name` / `event_name` survive. */
const SELECT = '*, venues(name), events(title)';

const STATUS = new Set<string>(BOOKING_STATUSES);

/** Base44 field name → `public.bookings` column. */
const COLUMN_ALIAS: Record<string, string> = {
  date: 'booking_date',
  time: 'booking_time',
};

/** `'22:30:00'` → `'22:30'` (Base44 `time` is what `<input type="time">` emits). */
function normalizeTime(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v) return undefined;
  const m = /^(\d{2}:\d{2})(?::00)?/.exec(v);
  return m ? m[1] : v;
}

function coerceGuests(v: unknown): number {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** Row (+ `venues(name)` / `events(title)` embeds) → the Base44 `Booking` shape. */
function toBooking(row: Record<string, unknown> | null): Booking {
  const r = row ?? {};
  const venue = r.venues as { name?: string } | null | undefined;
  const event = r.events as { title?: string } | null | undefined;
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    date: (r.booking_date as string | undefined) ?? (r.date as string | undefined),
    time: normalizeTime(r.booking_time) ?? normalizeTime(r.time),
    venue_name: venue?.name ?? (r.venue_name as string | undefined),
    event_name: event?.title ?? (r.event_name as string | undefined),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.venues;
  delete out.events;
  delete out.booking_date;
  delete out.booking_time;
  delete out.updated_at;
  delete out.customer_id; // internal FK — not a Base44 `Booking` field, no consumer
  return out as Booking;
}

/** Map a Base44-shaped patch to `bookings` columns, restricted to `allowed`. */
function toColumns(data: Partial<Booking>, allowed: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (!allowed.includes(k)) continue;
    const col = COLUMN_ALIAS[k] ?? k;
    if (col === 'booking_time') { out[col] = normalizeTime(v) ?? null; continue; }
    if (col === 'guests') { out[col] = coerceGuests(v); continue; }
    if (col === 'status') { out[col] = typeof v === 'string' && STATUS.has(v) ? v : 'pending'; continue; }
    if ((col === 'event_id' || col === 'preferred_staff_id') && (v === '' || v === undefined)) {
      out[col] = null; continue;
    }
    out[col] = v;
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  list                                                                       */
/* -------------------------------------------------------------------------- */

export async function listBookings(params: ListParams = {}): Promise<Booking[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('bookings').select(SELECT);

  for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
    if (k === 'created_date') continue;
    q = q.eq(COLUMN_ALIAS[k] ?? k, v as never); // venue_id / event_id / status are real columns
  }
  if (sort) {
    const desc = sort.startsWith('-');
    const raw = desc ? sort.slice(1) : sort;
    const col = raw === 'created_date' ? 'created_at' : (COLUMN_ALIAS[raw] ?? raw);
    q = q.order(col, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toBooking);
}

/* -------------------------------------------------------------------------- */
/*  create — direct RLS'd insert (owns_venue covers the venue-owner path)      */
/* -------------------------------------------------------------------------- */

export async function createBooking(data: Partial<Booking>): Promise<Booking> {
  const row = toColumns(data, BOOKING_CREATE_FIELDS);
  if (!row.venue_id) throw new Error('createBooking: venue_id is required');
  if (row.status == null) row.status = 'pending';
  if (row.guests == null) row.guests = 1;

  const { data: created, error } = await getSupabase()
    .from('bookings').insert(row).select(SELECT).single();
  if (error) {
    if (error.code === '23505') throw new Error('createBooking: booking reference already exists');
    if (/row-level security/i.test(error.message)) {
      throw new Error('createBooking: not permitted (venue member or the customer only)');
    }
    throw error;
  }
  return toBooking(created);
}

/* -------------------------------------------------------------------------- */
/*  update — direct RLS'd (venue member / the customer / admin)                */
/* -------------------------------------------------------------------------- */

export async function updateBooking(id: string, patch: Partial<Booking>): Promise<Booking> {
  const mapped = toColumns(patch, BOOKING_UPDATE_FIELDS);
  if (Object.keys(mapped).length === 0) throw new Error('updateBooking: no permitted fields in the patch');

  const { data, error } = await getSupabase()
    .from('bookings').update(mapped).eq('id', id).select(SELECT).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('updateBooking: not permitted (venue member, the customer, or an admin)');
  return toBooking(data);
}
