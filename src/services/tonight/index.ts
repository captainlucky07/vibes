import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { TonightFeed, TonightFeedParams } from './types';

export const { getTonightFeed } = resolve('tonight', { base44, supabase });
