import { table } from '../_base44';
import type { ListParams } from '../_shared';
import type { Review } from './types';

const Reviews = table<Review>('Review');

export const listReviews = (params: ListParams = {}): Promise<Review[]> => Reviews.list(params);
export const createReview = (data: Partial<Review>): Promise<Review> => Reviews.create(data);
