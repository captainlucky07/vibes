import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type {
  Artist, PromoterProfile, StaffProfile, RespondStaffAssociationAction,
} from './types';

export const {
  listArtists, getArtist, createArtist, updateArtist,
  listPromoterProfiles, createPromoterProfile, updatePromoterProfile,
  listStaffProfiles, createStaffProfile, updateStaffProfile,
  respondStaffAssociation,
} = resolve('artists', { base44, supabase });
