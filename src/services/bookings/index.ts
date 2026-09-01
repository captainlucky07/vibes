import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { Booking } from './types';

export const { listBookings, createBooking, updateBooking } = resolve('bookings', {
  base44,
  supabase,
});
