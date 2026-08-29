import { table } from '../_base44';
import type { ListParams } from '../_shared';
import type { Post, LikeRef } from './types';

const Posts = table<Post>('Post');
const Likes = table<LikeRef>('Like');

export const listPosts = (params: ListParams = {}): Promise<Post[]> => Posts.list(params);
export const createPost = (data: Partial<Post>): Promise<Post> => Posts.create(data);
export const updatePost = (id: string, data: Partial<Post>): Promise<Post> => Posts.update(id, data);

/** Like a post as `{ userId, postId }`. */
export const createLike = (args: { userId: string; postId: string }): Promise<LikeRef> =>
  Likes.create({ user_id: args.userId, post_id: args.postId });

/** Remove the caller's like(s) for a post. */
export const deleteLikes = (args: { userId: string; postId: string }): Promise<unknown> =>
  Likes.deleteMany({ user_id: args.userId, post_id: args.postId });
