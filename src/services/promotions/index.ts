import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { Campaign, PromotionProduct, Promotion } from './types';

export const {
  listCampaigns, createCampaign, updateCampaign,
  listPromotionProducts, createPromotionProduct, updatePromotionProduct,
  listPromotions,
} = resolve('promotions', { base44, supabase });
