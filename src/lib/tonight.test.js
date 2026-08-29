import { describe, it, expect } from 'vitest';
import {
  LIFECYCLE,
  lifecycleStatus,
  eventStatus,
  isLiveNow,
  isTonightEvent,
  isPublished,
  trendingScore,
  rankTonight,
  RANKING_WEIGHTS,
  resolveTimezone,
  freshnessBoost,
} from './tonight.js';

const at = (isoOffsetMinutes) => new Date(Date.now() + isoOffsetMinutes * 60_000).toISOString();
const NOW = new Date('2026-08-29T20:00:00.000Z');

function ev(overrides = {}) {
  return {
    id: overrides.id || 'e1',
    title: overrides.title || 'Test event',
    venue_id: overrides.venue_id || 'v1',
    start_time: overrides.start_time || '2026-08-29T22:00:00.000Z',
    end_time: overrides.end_time,
    publication_status: overrides.publication_status ?? 'published',
    ...overrides,
  };
}

describe('lifecycleStatus', () => {
  it('UPCOMING when start is far in the future', () => {
    expect(lifecycleStatus(ev({ start_time: '2026-08-30T22:00:00Z' }), NOW)).toBe(LIFECYCLE.UPCOMING);
  });

  it('STARTING_SOON within the 120-minute window', () => {
    expect(lifecycleStatus(ev({ start_time: '2026-08-29T21:00:00Z' }), NOW)).toBe(LIFECYCLE.STARTING_SOON);
  });

  it('LIVE between start and end', () => {
    expect(
      lifecycleStatus(ev({ start_time: '2026-08-29T19:00:00Z', end_time: '2026-08-29T23:00:00Z' }), NOW),
    ).toBe(LIFECYCLE.LIVE);
  });

  it('LIVE using the default 4h duration when end_time is absent', () => {
    expect(lifecycleStatus(ev({ start_time: '2026-08-29T18:00:00Z' }), NOW)).toBe(LIFECYCLE.LIVE);
  });

  it('ENDED after end', () => {
    expect(
      lifecycleStatus(ev({ start_time: '2026-08-29T10:00:00Z', end_time: '2026-08-29T14:00:00Z' }), NOW),
    ).toBe(LIFECYCLE.ENDED);
  });

  it('CANCELLED regardless of time', () => {
    expect(
      lifecycleStatus(ev({ start_time: '2026-08-29T19:30:00Z', publication_status: 'cancelled' }), NOW),
    ).toBe(LIFECYCLE.CANCELLED);
  });

  it('ignores the unreliable legacy Event.status for LIVE/ENDED', () => {
    const stale = ev({ status: 'live', start_time: '2026-08-20T20:00:00Z', end_time: '2026-08-20T23:00:00Z' });
    expect(lifecycleStatus(stale, NOW)).toBe(LIFECYCLE.ENDED);
  });
});

describe('eventStatus (legacy string mapping)', () => {
  it('maps to the strings the components consume', () => {
    expect(eventStatus(ev({ start_time: '2026-08-29T21:00:00Z' }), NOW)).toBe('starting_soon');
    expect(eventStatus(ev({ start_time: '2026-08-29T18:30:00Z' }), NOW)).toBe('live');
    expect(eventStatus(ev({ start_time: '2026-09-05T20:00:00Z' }), NOW)).toBe('scheduled');
  });
});

describe('isLiveNow / isPublished', () => {
  it('isLiveNow is true only when LIVE', () => {
    expect(isLiveNow(ev({ start_time: '2026-08-29T18:30:00Z' }), NOW)).toBe(true);
    expect(isLiveNow(ev({ start_time: '2026-08-29T21:00:00Z' }), NOW)).toBe(false);
  });
  it('isPublished treats missing/published as published', () => {
    expect(isPublished({})).toBe(true);
    expect(isPublished({ publication_status: 'draft' })).toBe(false);
  });
});

describe('isTonightEvent + timezone', () => {
  it('same calendar day in Africa/Johannesburg counts as tonight', () => {
    // 23:30 UTC on the 29th is 01:30 on the 30th in Johannesburg (UTC+2) — NOT tonight.
    expect(isTonightEvent(ev({ start_time: '2026-08-29T23:30:00Z' }), NOW, 'Africa/Johannesburg')).toBe(false);
    // 20:30 UTC on the 29th is 22:30 on the 29th in Johannesburg — tonight.
    expect(isTonightEvent(ev({ start_time: '2026-08-29T20:30:00Z', end_time: '2026-08-30T02:00:00Z' }), NOW, 'Africa/Johannesburg')).toBe(true);
  });

  it('drafts and cancelled events are never tonight', () => {
    expect(isTonightEvent(ev({ start_time: '2026-08-29T21:00:00Z', publication_status: 'draft' }), NOW)).toBe(false);
    expect(isTonightEvent(ev({ start_time: '2026-08-29T21:00:00Z', publication_status: 'cancelled' }), NOW)).toBe(false);
  });
});

describe('resolveTimezone', () => {
  it('prefers venue.timezone, then city map, then default', () => {
    expect(resolveTimezone({ timezone: 'Europe/London' }, 'Pretoria')).toBe('Europe/London');
    expect(resolveTimezone({}, 'Cape Town')).toBe('Africa/Johannesburg');
    expect(resolveTimezone({}, 'Nairobi')).toBe('Africa/Johannesburg'); // default, not hard-failure
  });
});

describe('trendingScore — real signals only', () => {
  it('is 0 with no signals and no stored counts', () => {
    expect(trendingScore(ev(), {}, NOW)).toBe(0);
  });

  it('sums weighted real signals', () => {
    const w = RANKING_WEIGHTS.ENGAGEMENT;
    const score = trendingScore(ev({ views: 10, saves: 2 }), { checkIns: 3, posts: 1 }, NOW);
    expect(score).toBe(3 * w.checkIns + 1 * w.posts + 10 * w.views + 2 * w.saves);
  });

  it('freshnessBoost decays to 0 over 24h and is 0 after', () => {
    expect(freshnessBoost({ created_date: at(-1) }, new Date())).toBeGreaterThan(0);
    expect(freshnessBoost({ created_date: at(-60 * 48) }, new Date())).toBe(0);
  });
});

describe('rankTonight', () => {
  const venueById = {
    v1: { id: 'v1', verified: true, lat: -25.75, lng: 28.19 },
    v2: { id: 'v2', verified: false, featured: true, lat: -25.75, lng: 28.19 },
  };

  it('returns the rank value (regression: it used to be dropped)', () => {
    const [row] = rankTonight([ev()], { venueById, now: NOW });
    expect(typeof row.rank).toBe('number');
    expect(Number.isNaN(row.rank)).toBe(false);
  });

  it('orders LIVE above STARTING_SOON above UPCOMING', () => {
    const live = ev({ id: 'live', start_time: '2026-08-29T18:30:00Z' });
    const soon = ev({ id: 'soon', start_time: '2026-08-29T21:00:00Z' });
    const later = ev({ id: 'later', start_time: '2026-08-29T23:59:00Z' });
    const order = rankTonight([later, soon, live], { venueById, now: NOW }).map((r) => r.event.id);
    expect(order).toEqual(['live', 'soon', 'later']);
  });

  it('flags sponsored rows and never hides the flag', () => {
    const organic = ev({ id: 'a', venue_id: 'v1' });
    const sponsored = ev({ id: 'b', venue_id: 'v2' });
    const rows = rankTonight([organic, sponsored], { venueById, now: NOW });
    expect(rows.find((r) => r.event.id === 'b').sponsored).toBe(true);
    expect(rows.find((r) => r.event.id === 'a').sponsored).toBe(false);
  });

  it('sponsored boost is capped and cannot overtake a LIVE organic event', () => {
    const liveOrganic = ev({ id: 'live', venue_id: 'v1', start_time: '2026-08-29T18:30:00Z' });
    const upcomingSponsored = ev({ id: 'spon', venue_id: 'v2', start_time: '2026-08-29T23:00:00Z' });
    const [first] = rankTonight([upcomingSponsored, liveOrganic], { venueById, now: NOW });
    expect(first.event.id).toBe('live');
  });
});
