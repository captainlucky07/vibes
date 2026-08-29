import type { Venue } from '../venues/types';
import type { EventRecord, EventArtistLink } from '../events/types';
import type { Artist } from '../artists/types';
import type { Post } from '../posts/types';
import type { CheckIn } from '../checkins/types';

/**
 * The raw source lists the Tonight screen ranks client-side today. Step 3 keeps
 * ranking in the page (`src/lib/tonight.js`, unchanged) and only moves the
 * fetching behind this service — same six queries, same order.
 *
 * Blueprint target: a single server-ranked `getTonightFeed({ city, geo, cursor })`
 * → 7 rails, backed by a Supabase RPC / Edge Function. That replaces this shape
 * at the tonight cutover; the page changes then, not now.
 */
export interface TonightFeed {
  venues: Venue[];
  events: EventRecord[];
  eventArtists: EventArtistLink[];
  artists: Artist[];
  posts: Post[];
  checkIns: CheckIn[];
}

export interface TonightFeedParams {
  city?: string;
}
