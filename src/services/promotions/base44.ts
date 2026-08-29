import { table } from '../_base44';
import type { ListParams } from '../_shared';
import type { Campaign, PromotionProduct, Promotion } from './types';

const Campaigns = table<Campaign>('Campaign');
const Products = table<PromotionProduct>('PromotionProduct');
const Promotions = table<Promotion>('Promotion');

/* -------- campaigns -------- */
export const listCampaigns = (params: ListParams = {}): Promise<Campaign[]> => Campaigns.list(params);
export const createCampaign = (data: Partial<Campaign>): Promise<Campaign> => Campaigns.create(data);
export const updateCampaign = (id: string, data: Partial<Campaign>): Promise<Campaign> =>
  Campaigns.update(id, data);

/* -------- promotion product catalog -------- */
export const listPromotionProducts = (params: ListParams = {}): Promise<PromotionProduct[]> =>
  Products.list(params);
export const createPromotionProduct = (
  data: Partial<PromotionProduct>,
): Promise<PromotionProduct> => Products.create(data);
export const updatePromotionProduct = (
  id: string, data: Partial<PromotionProduct>,
): Promise<PromotionProduct> => Products.update(id, data);

/* -------- legacy venue promotions (read) -------- */
export const listPromotions = (params: ListParams = {}): Promise<Promotion[]> =>
  Promotions.list(params);
