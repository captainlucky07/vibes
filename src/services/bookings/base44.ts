import { table } from '../_base44';
import type { ListParams } from '../_shared';
import type { Booking } from './types';

const Bookings = table<Booking>('Booking');

export const listBookings = (params: ListParams = {}): Promise<Booking[]> => Bookings.list(params);
export const createBooking = (data: Partial<Booking>): Promise<Booking> => Bookings.create(data);
export const updateBooking = (id: string, data: Partial<Booking>): Promise<Booking> =>
  Bookings.update(id, data);
