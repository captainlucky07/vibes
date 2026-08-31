import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { CheckIn, CheckInResult } from './types';

export const { listCheckIns, checkIn } = resolve('checkins', { base44, supabase });
