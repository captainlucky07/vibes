/**
 * Venue domain object.
 *
 * Step 3 note: the runtime object is currently the Base44 `Venue` entity, passed
 * through unchanged, so fields are Base44's `snake_case` (`vibe_score`,
 * `logo_url`, `owner_id`, `created_date`, …). The interface below is loose on
 * purpose. When `venues` moves to Supabase, `venues/supabase.ts` will map rows
 * into the *normalised* shape sketched in the comments and this type tightens to
 * match — no component changes, because components will already be reading these
 * fields through the service.
 */
export interface Venue {
  id: string;
  name: string;
  /** normalised target: `vibeScore` */
  vibe_score?: number;
  /** normalised target: `followerCount` */
  follower_count?: number;
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  verified?: boolean;
  featured?: boolean;
  /** normalised target: `subscriptionTier` */
  subscription_tier?: string;
  /** normalised target: `ownerId` */
  owner_id?: string;
  /** normalised target: `logoUrl` */
  logo_url?: string;
  /** normalised target: `coverUrl` */
  cover_url?: string;
  photos?: string[];
  /** normalised target: `createdAt` (ISO) */
  created_date?: string;
  [k: string]: unknown;
}
