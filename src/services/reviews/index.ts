import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { Review } from './types';

export const { listReviews, createReview } = resolve('reviews', { base44, supabase });
