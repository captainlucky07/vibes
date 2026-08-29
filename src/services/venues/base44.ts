import { table } from '../_base44';
import type { ListParams } from '../_shared';
import type { Venue } from './types';

const T = table<Venue>('Venue');

/** List venues, or filter them when `where` is given — Base44 pass-through. */
export const listVenues = (params: ListParams = {}): Promise<Venue[]> => T.list(params);
export const getVenue = (id: string): Promise<Venue> => T.get(id);
export const createVenue = (data: Partial<Venue>): Promise<Venue> => T.create(data);
export const updateVenue = (id: string, data: Partial<Venue>): Promise<Venue> => T.update(id, data);
