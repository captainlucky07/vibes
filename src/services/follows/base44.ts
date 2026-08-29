import { table } from '../_base44';
import type { ListParams } from '../_shared';
import type { Follow } from './types';

const Follows = table<Follow>('Follow');

export const listFollows = (params: ListParams = {}): Promise<Follow[]> => Follows.list(params);
export const createFollow = (data: Partial<Follow>): Promise<Follow> => Follows.create(data);
/** Delete every follow row matching `where` (used to unfollow). */
export const deleteFollows = (where: Record<string, unknown>): Promise<unknown> =>
  Follows.deleteMany(where);
