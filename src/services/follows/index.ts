import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { Follow } from './types';

export const { listFollows, createFollow, deleteFollows } = resolve('follows', {
  base44,
  supabase,
});
