import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { BusinessApplication } from './types';

export const {
  listBusinessApplications, createBusinessApplication, updateBusinessApplication,
} = resolve('businesses', { base44, supabase });
