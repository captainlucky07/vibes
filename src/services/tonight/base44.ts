import { table } from '../_base44';
import type { Venue } from '../venues/types';
import type { EventRecord, EventArtistLink } from '../events/types';
import type { Artist } from '../artists/types';
import type { Post } from '../posts/types';
import type { CheckIn } from '../checkins/types';
import type { TonightFeed, TonightFeedParams } from './types';

const Venues = table<Venue>('Venue');
const Events = table<EventRecord>('Event');
const EventArtists = table<EventArtistLink>('EventArtist');
const Artists = table<Artist>('Artist');
const Posts = table<Post>('Post');
const CheckIns = table<CheckIn>('CheckIn');

/**
 * Fetch the six source lists the Tonight screen ranks. Queries mirror the
 * pre-seam `Home.jsx` `Promise.all` exactly (same order tokens, same limits) so
 * behaviour is identical. `city` is accepted for the future server-ranked API
 * but is not used client-side yet (the page still filters by city itself).
 */
export async function getTonightFeed(_params: TonightFeedParams = {}): Promise<TonightFeed> {
  const [venues, events, eventArtists, artists, posts, checkIns] = await Promise.all([
    Venues.list({ sort: '-vibe_score', limit: 60 }),
    Events.list({ sort: '-start_time', limit: 80 }),
    EventArtists.list({ sort: '-created_date', limit: 120 }),
    Artists.list({ sort: '-follower_count', limit: 40 }),
    Posts.list({ where: { status: 'active' }, sort: '-created_date', limit: 24 }),
    CheckIns.list({ sort: '-created_date', limit: 100 }),
  ]);
  return { venues, events, eventArtists, artists, posts, checkIns };
}
