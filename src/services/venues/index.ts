import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { Venue } from './types';

export const { listVenues, getVenue, createVenue, updateVenue } = resolve('venues', {
  base44,
  supabase,
});
