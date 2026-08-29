import { haversine } from '@/lib/nightlife';

/* ============================================================================
 * EVENT STATUS — three independent concepts (do not conflate)
 *
 *   1. publication status  → Event.publication_status  (draft|published|cancelled|completed)
 *                            workflow state, author-controlled. `isPublished()`.
 *   2. lifecycle status    → DERIVED from start_time / end_time / now.
 *                            UPCOMING | STARTING_SOON | LIVE | ENDED (+ CANCELLED).
 *                            never stored, never manually set. `lifecycleStatus()`.
 *   3. verification status → on Venue/Artist/Promoter/Staff, unrelated to events.
 *
 * The legacy `Event.status` field (scheduled|live|ended|cancelled) is IGNORED for
 * lifecycle — it is unreliable. Only `publication_status === 'cancelled'` (or the
 * legacy `status === 'cancelled'`) suppresses an event.
 * ==========================================================================*/

export const LIFECYCLE = {
  UPCOMING: 'UPCOMING',
  STARTING_SOON: 'STARTING_SOON',
  LIVE: 'LIVE',
  ENDED: 'ENDED',
  CANCELLED: 'CANCELLED',
};

// Minutes before start_time that an event counts as "starting soon".
export const STARTING_SOON_MINUTES = 120;
// Fallback event duration when end_time is absent.
export const DEFAULT_EVENT_DURATION_MS = 4 * 60 * 60 * 1000;

/* ---- Timezone -------------------------------------------------------------
 * LIVE/UPCOMING/ENDED are absolute-instant comparisons and need NO timezone.
 * Timezone only matters for "is this on the same calendar day" (the Tonight
 * boundary) and for display. South Africa is the launch market but the design
 * is not hard-coded to it — resolution order: venue → city map → default.
 * -----------------------------------------------------------------------*/
export const DEFAULT_TIMEZONE = 'Africa/Johannesburg';

export const CITY_TIMEZONES = {
  Pretoria: 'Africa/Johannesburg',
  Johannesburg: 'Africa/Johannesburg',
  'Cape Town': 'Africa/Johannesburg',
  Durban: 'Africa/Johannesburg',
};

export function resolveTimezone(venue, city) {
  return (
    venue?.timezone ||
    (city && CITY_TIMEZONES[city]) ||
    (venue?.city && CITY_TIMEZONES[venue.city]) ||
    DEFAULT_TIMEZONE
  );
}

// yyyy-mm-dd for `date` as seen in `timeZone`.
function calendarDayInZone(date, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  }
}

/* ---- Lifecycle ---------------------------------------------------------- */

export function isCancelled(event) {
  return event?.status === 'cancelled' || event?.publication_status === 'cancelled';
}

export function eventEnd(event) {
  const start = new Date(event.start_time);
  if (event.end_time) return new Date(event.end_time);
  return new Date(start.getTime() + DEFAULT_EVENT_DURATION_MS);
}

export function lifecycleStatus(event, now = new Date()) {
  if (!event || !event.start_time) return LIFECYCLE.UPCOMING;
  if (isCancelled(event)) return LIFECYCLE.CANCELLED;
  const start = new Date(event.start_time);
  if (isNaN(start.getTime())) return LIFECYCLE.UPCOMING;
  const end = eventEnd(event);
  if (now < start) {
    const mins = (start - now) / 60000;
    return mins <= STARTING_SOON_MINUTES ? LIFECYCLE.STARTING_SOON : LIFECYCLE.UPCOMING;
  }
  return now <= end ? LIFECYCLE.LIVE : LIFECYCLE.ENDED;
}

// Back-compat: existing components consume these lowercase strings.
const LEGACY_MAP = {
  [LIFECYCLE.UPCOMING]: 'scheduled',
  [LIFECYCLE.STARTING_SOON]: 'starting_soon',
  [LIFECYCLE.LIVE]: 'live',
  [LIFECYCLE.ENDED]: 'ended',
  [LIFECYCLE.CANCELLED]: 'cancelled',
};
export function eventStatus(event, now = new Date()) {
  return LEGACY_MAP[lifecycleStatus(event, now)];
}

export function isLiveNow(event, now = new Date()) {
  return lifecycleStatus(event, now) === LIFECYCLE.LIVE;
}

export function isPublished(event) {
  return !event.publication_status || event.publication_status === 'published';
}

// "Tonight" = live, starting soon, or starting on the same calendar day in the
// venue/city timezone.
export function isTonightEvent(event, now = new Date(), timezone = DEFAULT_TIMEZONE) {
  if (!isPublished(event) || isCancelled(event)) return false;
  const st = lifecycleStatus(event, now);
  if (st === LIFECYCLE.LIVE || st === LIFECYCLE.STARTING_SOON) return true;
  if (st === LIFECYCLE.ENDED) return false;
  const start = new Date(event.start_time);
  if (isNaN(start.getTime())) return false;
  return calendarDayInZone(start, timezone) === calendarDayInZone(now, timezone);
}

/* ============================================================================
 * TONIGHT RANKING — transparent, real-signal-only
 *
 * A single implementation, used by every Tonight rail. All weights are exported
 * as RANKING_WEIGHTS so the algorithm is inspectable and testable. No signal is
 * fabricated: a missing signal contributes 0, never a guess.
 *
 * score =  lifecycle bonus            LIVE +1000 / STARTING_SOON +500 / else 0
 *        + proximity                  max(0, 50 - distanceKm)          (0 if unknown)
 *        + genre match                +30 if event genre ∈ user tastes
 *        + engagement (trendScore)    checkIns·3 + posts·2 + views·1 + saves·2
 *                                     + shares·1.5 + ticketInterest·2 + bookings·3
 *                                     + freshnessBoost
 *        + verified venue             +15
 *        + sponsored boost            +SPONSORED_BOOST, CAPPED, and the row is
 *                                     flagged `sponsored:true` so the UI can label
 *                                     it — it never masquerades as organic.
 *
 * `trend` (engagement only, no lifecycle/sponsor bias) is returned separately so
 * the "Trending Tonight" rail can sort by genuine engagement alone.
 * ==========================================================================*/

export const RANKING_WEIGHTS = {
  LIFECYCLE_LIVE: 1000,
  LIFECYCLE_STARTING_SOON: 500,
  PROXIMITY_MAX: 50, // points at 0km, linear to 0 at 50km
  GENRE_MATCH: 30,
  VERIFIED_VENUE: 15,
  SPONSORED_BOOST: 40, // capped, disclosed
  ENGAGEMENT: {
    checkIns: 3,
    posts: 2,
    views: 1,
    saves: 2,
    shares: 1.5,
    ticketInterest: 2,
    bookings: 3,
  },
  FRESHNESS_MAX: 15, // for events created in the last 24h, decaying
};

export function freshnessBoost(event, now = new Date()) {
  const created = event.created_date ? new Date(event.created_date) : null;
  if (!created || isNaN(created.getTime())) return 0;
  const hours = (now - created) / 3_600_000;
  if (hours < 0 || hours > 24) return 0;
  return RANKING_WEIGHTS.FRESHNESS_MAX * (1 - hours / 24);
}

// Engagement-only score. Real signals only.
export function trendingScore(event, signals = {}, now = new Date()) {
  const w = RANKING_WEIGHTS.ENGAGEMENT;
  const s = {
    checkIns: signals.checkIns || 0,
    posts: signals.posts || 0,
    views: event.views || 0,
    saves: event.saves || 0,
    shares: event.shares || 0,
    ticketInterest: signals.ticketInterest || 0,
    bookings: signals.bookings || 0,
  };
  return (
    s.checkIns * w.checkIns +
    s.posts * w.posts +
    s.views * w.views +
    s.saves * w.saves +
    s.shares * w.shares +
    s.ticketInterest * w.ticketInterest +
    s.bookings * w.bookings +
    freshnessBoost(event, now)
  );
}

export function eventDistance(event, venue, userLat, userLng) {
  if (userLat == null || userLng == null || !venue || venue.lat == null || venue.lng == null) return null;
  return haversine(userLat, userLng, venue.lat, venue.lng);
}

export function isSponsored(event, venue) {
  return Boolean(event?.featured || venue?.featured);
}

/**
 * Rank a list of tonight events. Returns an array of
 * `{ event, venue, dist, lifecycle, st, trend, rank, sponsored }`
 * sorted by `rank` descending.
 */
export function rankTonight(events, opts = {}) {
  const { user, signals, userLat, userLng, venueById, now = new Date() } = opts;
  const tastes = user?.music_tastes || [];
  const W = RANKING_WEIGHTS;

  return events
    .map((event) => {
      const venue = venueById ? venueById[event.venue_id] : null;
      const dist = eventDistance(event, venue, userLat, userLng);
      const sig = (signals && signals[event.id]) || {};
      const trend = trendingScore(event, sig, now);
      const lifecycle = lifecycleStatus(event, now);
      const sponsored = isSponsored(event, venue);

      let rank = 0;
      if (lifecycle === LIFECYCLE.LIVE) rank += W.LIFECYCLE_LIVE;
      else if (lifecycle === LIFECYCLE.STARTING_SOON) rank += W.LIFECYCLE_STARTING_SOON;
      if (dist != null) rank += Math.max(0, W.PROXIMITY_MAX - dist);
      if (event.music_genre && tastes.includes(event.music_genre)) rank += W.GENRE_MATCH;
      rank += trend;
      if (venue?.verified) rank += W.VERIFIED_VENUE;
      if (sponsored) rank += W.SPONSORED_BOOST;

      return {
        event,
        venue,
        dist,
        lifecycle,
        st: LEGACY_MAP[lifecycle],
        trend,
        rank,
        sponsored,
      };
    })
    .sort((a, b) => b.rank - a.rank);
}

/* ---- misc -------------------------------------------------------------- */

export function isSameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
