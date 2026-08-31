import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { Post, LikeRef } from './types';

export const { listPosts, createPost, updatePost, createLike, deleteLikes } = resolve('posts', {
  base44,
  supabase,
});
