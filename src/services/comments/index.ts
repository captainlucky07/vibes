import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { Comment } from './types';

export const { listComments, createComment } = resolve('comments', { base44, supabase });
