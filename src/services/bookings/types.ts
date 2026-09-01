/**
 * Table bookings. Phase 1 Step 16: the Base44 `Booking` shape the React
 * components speak, mapped by `bookings/supabase.ts` onto `public.bookings`
 * (migration 0011).
 *
 * Field mapping (Base44 → Supabase column):
 *   date                 → booking_date
 *   time                 → booking_time   (HH:MM:SS normalised back to HH:MM on read)
 *   venue_name           → derived from the `venues(name)` embed on read; DROPPED on write
 *   event_name           → derived from the `events(title)` embed on read; DROPPED on write
 *   venue_owner_id       → DROPPED (no Supabase column, no consumer) — ownership is
 *                          `venues.business_id → business_members`
 *   customer_id          → not a Base44 field; set by the migration from the
 *                          Base44 `created_by_id`, never trusted from the client
 * Everything else (customer_name/phone/email, event_id, package_name, guests,
 * preferred_staff_id/name, status, reference, notes) is 1:1.
 */
export interface Booking {
  id: string;
  venue_id?: string;
  venue_name?: string;
  event_id?: string;
  event_name?: string;
  customer_id?: string;
  customer_name?: string;
  customer_phone?: string;
  customer_email?: string;
  date?: string;
  time?: string;
  package_name?: string;
  guests?: number;
  preferred_staff_id?: string;
  preferred_staff_name?: string;
  status?: string;
  reference?: string;
  notes?: string;
  created_date?: string;
  [k: string]: unknown;
}

/** `public.booking_status` (0002). Base44 has the first five; `no_show` is Supabase-only. */
export const BOOKING_STATUSES = [
  'pending', 'confirmed', 'declined', 'cancelled', 'completed', 'no_show',
] as const;

/**
 * Fields a client may set on create. `venue_name` / `event_name` /
 * `venue_owner_id` / `customer_id` / `id` are deliberately absent.
 */
export const BOOKING_CREATE_FIELDS = [
  'venue_id', 'event_id', 'customer_name', 'customer_phone', 'customer_email',
  'date', 'time', 'package_name', 'guests', 'preferred_staff_id',
  'preferred_staff_name', 'status', 'reference', 'notes',
] as const;

/** Fields a client may change on update — `venue_id` / `reference` / `customer_id` are not. */
export const BOOKING_UPDATE_FIELDS = [
  'event_id', 'customer_name', 'customer_phone', 'customer_email',
  'date', 'time', 'package_name', 'guests', 'preferred_staff_id',
  'preferred_staff_name', 'status', 'notes',
] as const;
