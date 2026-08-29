import { table, invokeFn } from '../_base44';
import type { ListParams } from '../_shared';
import type {
  Artist, PromoterProfile, StaffProfile, RespondStaffAssociationAction,
} from './types';

const Artists = table<Artist>('Artist');
const Promoters = table<PromoterProfile>('PromoterProfile');
const Staff = table<StaffProfile>('StaffProfile');

/* -------- artists -------- */
export const listArtists = (params: ListParams = {}): Promise<Artist[]> => Artists.list(params);
export const getArtist = (id: string): Promise<Artist> => Artists.get(id);
export const createArtist = (data: Partial<Artist>): Promise<Artist> => Artists.create(data);
export const updateArtist = (id: string, data: Partial<Artist>): Promise<Artist> =>
  Artists.update(id, data);

/* -------- promoter profiles -------- */
export const listPromoterProfiles = (params: ListParams = {}): Promise<PromoterProfile[]> =>
  Promoters.list(params);
export const createPromoterProfile = (data: Partial<PromoterProfile>): Promise<PromoterProfile> =>
  Promoters.create(data);
export const updatePromoterProfile = (
  id: string, data: Partial<PromoterProfile>,
): Promise<PromoterProfile> => Promoters.update(id, data);

/* -------- staff profiles -------- */
export const listStaffProfiles = (params: ListParams = {}): Promise<StaffProfile[]> =>
  Staff.list(params);
export const createStaffProfile = (data: Partial<StaffProfile>): Promise<StaffProfile> =>
  Staff.create(data);
export const updateStaffProfile = (id: string, data: Partial<StaffProfile>): Promise<StaffProfile> =>
  Staff.update(id, data);

/** Venue owner / admin approves or rejects a staff→venue association request
 *  (server-verified — functions/respondStaffAssociation.js). */
export const respondStaffAssociation = (
  args: { staffProfileId: string; action: RespondStaffAssociationAction },
): Promise<{ staff: StaffProfile }> =>
  invokeFn('respondStaffAssociation', {
    staff_profile_id: args.staffProfileId,
    action: args.action,
  });
