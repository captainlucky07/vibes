/**
 * Event-domain objects. Step 3: runtime shapes are the Base44 `Event`,
 * `EventArtist` and `CommunityEvent` entities passed through unchanged.
 *
 * Blueprint normalisation targets (applied at the Supabase cutover, not now):
 *   Event.start_time  → startAt        Event.end_time   → endAt
 *   Event.venue_id    → venueId        Event.flyer_url  → flyerUrl
 *   Event.created_date → createdAt
 *   EventArtist.event_id/artist_id/artist_name → eventId/artistId/artistName
 *   CommunityEvent    → Event with kind='community' (creator_id → hostUserId)
 */
export interface EventRecord {
  id: string;
  title: string;
  /** normalised target: `startAt` (ISO) */
  start_time?: string;
  /** normalised target: `endAt` (ISO) */
  end_time?: string;
  /** normalised target: `venueId` */
  venue_id?: string;
  venue_name?: string;
  publication_status?: string;
  status?: string;
  featured?: boolean;
  has_tickets?: boolean;
  has_tables?: boolean;
  price_from?: number;
  views?: number;
  saves?: number;
  shares?: number;
  promoter_id?: string;
  created_date?: string;
  [k: string]: unknown;
}

export interface EventArtistLink {
  id: string;
  event_id: string;
  artist_id: string;
  artist_name?: string;
  status?: string;
  role?: string;
  requested_at?: string;
  responded_at?: string;
  [k: string]: unknown;
}

export interface CommunityEventRecord {
  id: string;
  title: string;
  start_time?: string;
  status?: string;
  created_date?: string;
  [k: string]: unknown;
}

export type RespondEventArtistAction = 'confirm' | 'decline';
