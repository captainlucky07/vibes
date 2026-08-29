import { table } from '../_base44';
import type { ListParams } from '../_shared';
import type { BusinessApplication } from './types';

const Applications = table<BusinessApplication>('BusinessApplication');

export const listBusinessApplications = (params: ListParams = {}): Promise<BusinessApplication[]> =>
  Applications.list(params);
export const createBusinessApplication = (
  data: Partial<BusinessApplication>,
): Promise<BusinessApplication> => Applications.create(data);
export const updateBusinessApplication = (
  id: string, data: Partial<BusinessApplication>,
): Promise<BusinessApplication> => Applications.update(id, data);
