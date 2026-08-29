import { table } from '../_base44';
import type { ListParams } from '../_shared';
import type { Comment } from './types';

const Comments = table<Comment>('Comment');

export const listComments = (params: ListParams = {}): Promise<Comment[]> => Comments.list(params);
export const createComment = (data: Partial<Comment>): Promise<Comment> => Comments.create(data);
