/**
 * Supabase provider for the Tonight domain (Phase 1 Step 19 — the final domain).
 * Selected only when `VITE_BACKEND_tonight=supabase` (staging). Production keeps
 * the flag unset and stays on Base44; `tonight/base44.ts` is unchanged.
 *
 * Tonight has NO table and NO data of its own. `getTonightFeed` is pure
 * orchestration: it fetches the same six source lists the Base44 impl fetches
 * (same order tokens, same limits, same `where`), only from the already-migrated
 * Supabase domain providers instead of from Base44:
 *
 *   Base44 impl                          →  this impl
 *   Venue.list(-vibe_score, 60)          →  venues.listVenues
 *   Event.list(-start_time, 80)          →  events.listEvents
 *   EventArtist.list(-created_date, 120) →  events.listEventArtists
 *   Artist.list(-follower_count, 40)     →  artists.listArtists
 *   Post.list({status:active}, ...,24)   →  posts.listPosts
 *   CheckIn.list(-created_date, 100)     →  checkins.listCheckIns
 *
 * Each sibling provider already:
 *   - maps its rows to the Base44 field names the ranking + UI expect
 *     (`start_time`, `end_time`, `created_date`, `follower_count`, `vibe_score`,
 *      `music_genre`, `has_tables`, `views`/`saves`/`shares`, `artist_name`, …),
 *   - enforces its own RLS (all six SELECT policies are public / authenticated:
 *     `venues`/`artists`/`event_artists`/`check_ins` = `using (true)`,
 *     `events` = published-or-owner, `posts` = active-or-author) — so no private
 *     business / campaign / budget / admin data can reach this feed,
 *   - is covered by its own provider + RLS + migration tests.
 *
 * The ranking (`src/lib/tonight.js` `rankTonight` / `lifecycleStatus` /
 * `isTonightEvent` / `trendingScore`) stays entirely client-side and UNCHANGED —
 * it consumes these raw lists exactly as before. `Home.jsx` is unchanged.
 *
 * No Edge Function, no RPC, no new schema, no service-role use. The browser only
 * ever holds the anon key + the user's session.
 */
import * as venues from '../venues/supabase';
import * as events from '../events/supabase';
import * as artists from '../artists/supabase';
import * as posts from '../posts/supabase';
import * as checkins from '../checkins/supabase';
import type { TonightFeed, TonightFeedParams } from './types';

/**
 * Fetch the six source lists the Tonight screen ranks. Mirrors
 * `tonight/base44.ts` exactly (same order tokens, same limits, same `where`).
 * `params.city` is accepted for the future server-ranked API but is not used
 * here — the page still filters by city itself, identical to the Base44 path.
 */
export async function getTonightFeed(_params: TonightFeedParams = {}): Promise<TonightFeed> {
  const [venueList, eventList, eventArtistList, artistList, postList, checkInList] = await Promise.all([
    venues.listVenues({ sort: '-vibe_score', limit: 60 }),
    events.listEvents({ sort: '-start_time', limit: 80 }),
    events.listEventArtists({ sort: '-created_date', limit: 120 }),
    artists.listArtists({ sort: '-follower_count', limit: 40 }),
    posts.listPosts({ where: { status: 'active' }, sort: '-created_date', limit: 24 }),
    checkins.listCheckIns({ sort: '-created_date', limit: 100 }),
  ]);

  return {
    venues: venueList,
    events: eventList,
    eventArtists: eventArtistList,
    artists: artistList,
    posts: postList,
    checkIns: checkInList,
  };
}
