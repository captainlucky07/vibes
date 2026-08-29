/**
 * Table bookings. Step 3: Base44 `Booking` pass-through. (This is the existing
 * lightweight booking record — not the later payments/ticketing work.)
 */
export interface Booking {
  id: string;
  venue_id?: string;
  event_id?: string;
  customer_id?: string;
  customer_name?: string;
  booking_date?: string;
  status?: string;
  created_date?: string;
  [k: string]: unknown;
}
