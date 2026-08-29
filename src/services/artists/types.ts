/**
 * Professional-profile domain: Artist, PromoterProfile, StaffProfile. The
 * blueprint groups these ("professional roles derived from owning a profile
 * row" — §4), so they share one service. Step 3: Base44 entity pass-through.
 *
 * Normalisation targets (later cutover): `stage_name`→`stageName`,
 * `user_id`→`userId`, `venue_id`→`venueId`, `verification_status`→`verificationStatus`.
 */
export interface Artist {
  id: string;
  user_id?: string;
  stage_name?: string;
  verification_status?: string;
  verified?: boolean;
  follower_count?: number;
  genres?: string[];
  city?: string;
  created_date?: string;
  [k: string]: unknown;
}

export interface PromoterProfile {
  id: string;
  user_id?: string;
  organization_name?: string;
  verification_status?: string;
  verified?: boolean;
  city?: string;
  created_date?: string;
  [k: string]: unknown;
}

export interface StaffProfile {
  id: string;
  user_id?: string;
  full_name?: string;
  venue_id?: string;
  venue_name?: string;
  association_status?: string;
  verification_status?: string;
  verified?: boolean;
  created_date?: string;
  [k: string]: unknown;
}

export type RespondStaffAssociationAction = 'approve' | 'reject';
