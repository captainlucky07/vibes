import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { base44 } from '@/api/base44Client';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { updateMyProfile } from '@/api/profile';
import SectionHeader from '@/components/SectionHeader';
import SectionEmpty from '@/components/tonight/SectionEmpty';
import TonightHeader from '@/components/tonight/TonightHeader';
import LiveEventCard from '@/components/tonight/LiveEventCard';
import EventRailCard from '@/components/tonight/EventRailCard';
import DJNowCard from '@/components/tonight/DJNowCard';
import PostNowTile from '@/components/tonight/PostNowTile';
import CheckedInCard from '@/components/tonight/CheckedInCard';
import { Radio, Flame, Users, CalendarDays, Armchair, Music2 } from 'lucide-react';
import { haversine } from '@/lib/nightlife';
import { eventStatus, isLiveNow, isTonightEvent, rankTonight, isSameDay, resolveTimezone } from '@/lib/tonight';

export default function Home() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  const startingSoonRef = useRef(null);
  const [venues, setVenues] = useState([]);
  const [events, setEvents] = useState([]);
  const [eventArtists, setEventArtists] = useState([]);
  const [artists, setArtists] = useState([]);
  const [posts, setPosts] = useState([]);
  const [checkIns, setCheckIns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [city, setCity] = useState('Pretoria');
  const [userLoc, setUserLoc] = useState({ lat: null, lng: null });
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    if (user === undefined) return;
    if (user && !user.city) { nav('/onboarding'); return; }
    setCity(user?.city || 'Pretoria');
    setUserLoc({ lat: user?.lat ?? null, lng: user?.lng ?? null });
    let cancelled = false;
    (async () => {
      setLoadError(false);
      try {
        const [v, e, ea, a, p, c] = await Promise.all([
          base44.entities.Venue.list('-vibe_score', 60),
          base44.entities.Event.list('-start_time', 80),
          base44.entities.EventArtist.list('-created_date', 120),
          base44.entities.Artist.list('-follower_count', 40),
          base44.entities.Post.filter({ status: 'active' }, '-created_date', 24),
          base44.entities.CheckIn.list('-created_date', 100),
        ]);
        if (cancelled) return;
        setVenues(v); setEvents(e); setEventArtists(ea); setArtists(a); setPosts(p); setCheckIns(c);
      } catch {
        // Never silently degrade the landing screen to "nothing on tonight".
        if (!cancelled) setLoadError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user?.id, user?.city]);

  const onCityChange = async (c) => {
    setCity(c);
    if (user) { try { await updateMyProfile({ city: c }); } catch {} }
  };

  const onLocate = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserLoc(loc);
        setLocating(false);
        if (user) updateMyProfile(loc).catch(() => {});
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const venueById = useMemo(() => Object.fromEntries(venues.map(v => [v.id, v])), [venues]);
  const artistById = useMemo(() => Object.fromEntries(artists.map(a => [a.id, a])), [artists]);
  const distFor = (venue) => (userLoc.lat != null && venue?.lat != null ? haversine(userLoc.lat, userLoc.lng, venue.lat, venue.lng) : null);

  const tonightEvents = useMemo(() => {
    const now = new Date();
    return events.filter(e => {
      const v = venueById[e.venue_id];
      if (!v) return false;
      if (!isTonightEvent(e, now, resolveTimezone(v, city))) return false;
      return !v.city || v.city === city;
    });
  }, [events, venueById, city]);

  const ranked = useMemo(() => rankTonight(tonightEvents, {
    user, signals: {}, userLat: userLoc.lat, userLng: userLoc.lng, venueById,
  }), [tonightEvents, user, userLoc, venueById]);
  const distByEvent = useMemo(() => Object.fromEntries(ranked.map(r => [r.event.id, r.dist])), [ranked]);

  const liveNow = useMemo(() => tonightEvents.filter(e => isLiveNow(e)), [tonightEvents]);
  const startingSoon = useMemo(() => tonightEvents
    .filter(e => eventStatus(e) === 'starting_soon')
    .sort((a, b) => new Date(a.start_time) - new Date(b.start_time)), [tonightEvents]);

  // Real engagement signals per event (check-ins + posts). No fabrication.
  const eventSignals = useMemo(() => {
    const now = new Date();
    const sig = {};
    tonightEvents.forEach(e => { sig[e.id] = { checkIns: 0, posts: 0 }; });
    const liveByVenue = {};
    liveNow.forEach(e => { if (e.venue_id && !liveByVenue[e.venue_id]) liveByVenue[e.venue_id] = e.id; });
    checkIns.forEach(c => {
      if (!isSameDay(new Date(c.created_date), now)) return;
      if (c.event_id && sig[c.event_id]) sig[c.event_id].checkIns++;
      else if (c.venue_id && liveByVenue[c.venue_id]) sig[liveByVenue[c.venue_id]].checkIns++;
    });
    posts.forEach(p => {
      if (p.event_id && sig[p.event_id]) sig[p.event_id].posts++;
    });
    return sig;
  }, [tonightEvents, liveNow, checkIns, posts]);

  const rankedWithSignals = useMemo(() => rankTonight(tonightEvents, {
    user, signals: eventSignals, userLat: userLoc.lat, userLng: userLoc.lng, venueById,
  }), [tonightEvents, eventSignals, user, userLoc, venueById]);
  // Trending = genuine engagement only, sorted by that engagement (never lifecycle
  // or sponsor bias, never fabricated).
  const trending = useMemo(
    () => rankedWithSignals.filter(r => r.trend > 0).sort((a, b) => b.trend - a.trend).slice(0, 10),
    [rankedWithSignals]
  );

  // Most checked-in (real CheckIn records, today).
  const mostCheckedIn = useMemo(() => {
    const now = new Date();
    const counts = {};
    checkIns.forEach(c => {
      if (!isSameDay(new Date(c.created_date), now)) return;
      if (c.venue_id) counts[c.venue_id] = (counts[c.venue_id] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([vid, count]) => ({ venue: venueById[vid], count }))
      .filter(x => x.venue && (!x.venue.city || x.venue.city === city))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  }, [checkIns, venueById, city]);

  // People are posting now (active posts tied to tonight venues/events).
  const postsNow = useMemo(() => {
    const tonightVenueIds = new Set(tonightEvents.map(e => e.venue_id));
    const tonightEventIds = new Set(tonightEvents.map(e => e.id));
    return posts.filter(p => {
      if (p.event_id && tonightEventIds.has(p.event_id)) return true;
      if (p.venue_id && tonightVenueIds.has(p.venue_id)) return true;
      return false;
    }).slice(0, 12);
  }, [posts, tonightEvents]);

  // DJs playing tonight — only confirmed EventArtist links, enriched with event/venue.
  const djsTonight = useMemo(() => {
    const tonightEventIds = new Set(tonightEvents.map(e => e.id));
    const confirmed = eventArtists.filter(ea => tonightEventIds.has(ea.event_id) && ea.status === 'confirmed');
    return confirmed.map(ea => {
      const artist = artistById[ea.artist_id];
      const event = tonightEvents.find(e => e.id === ea.event_id);
      const venue = event ? venueById[event.venue_id] : null;
      return { artist, event, venue };
    }).filter(x => x.artist);
  }, [eventArtists, tonightEvents, artistById, venueById]);

  const tablesAvailable = useMemo(() => tonightEvents.filter(e => e.has_tables), [tonightEvents]);

  if (loading) return <div className="p-8 text-center text-muted-foreground animate-pulse">Loading tonight…</div>;

  if (loadError) return (
    <div className="p-8 text-center space-y-3">
      <p className="text-sm text-muted-foreground">Couldn&apos;t load tonight&apos;s nightlife.</p>
      <button onClick={() => window.location.reload()} className="text-xs font-semibold px-4 py-2 rounded-xl bg-secondary/60 border border-border">Try again</button>
    </div>
  );

  const Rail = ({ children }) => <div className="flex gap-3 overflow-x-auto px-4 pb-2 no-scrollbar">{children}</div>;
  const scrollToStartingSoon = () => startingSoonRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="pb-6 animate-fade-in">
      <TonightHeader city={city} liveCount={liveNow.length} onCityChange={onCityChange} onLocate={onLocate} locating={locating} />

      {/* 1. LIVE NOW — real current-time window only */}
      <section id="live-now">
        <SectionHeader title="Live Now" icon={Radio} action={liveNow.length ? 'See all' : undefined} onAction={() => nav('/events')} />
        {liveNow.length > 0 ? (
          <Rail>{liveNow.map(e => {
            const djs = eventArtists.filter(x => x.event_id === e.id && x.status === 'confirmed')
              .map(x => ({ name: x.artist_name || artistById[x.artist_id]?.stage_name }));
            return <LiveEventCard key={e.id} event={e} distance={distByEvent[e.id]} djs={djs} checkInCount={eventSignals[e.id]?.checkIns} postCount={eventSignals[e.id]?.posts} />;
          })}</Rail>
        ) : (
          <SectionEmpty message="Nothing live near you right now." actionLabel="See what's starting soon →" onAction={scrollToStartingSoon} />
        )}
      </section>

      {/* 2. STARTING SOON */}
      <section id="starting-soon" ref={startingSoonRef}>
        <SectionHeader title="Starting Soon" icon={CalendarDays} action={startingSoon.length ? 'See all' : undefined} onAction={() => nav('/events')} />
        {startingSoon.length > 0 ? (
          <Rail>{startingSoon.map(e => <EventRailCard key={e.id} event={e} distance={distByEvent[e.id]} />)}</Rail>
        ) : (
          <SectionEmpty message="Nothing starting soon. Check out later tonight." />
        )}
      </section>

      {/* 3. TRENDING TONIGHT — genuine signals only */}
      <section id="trending">
        <SectionHeader title="Trending Tonight" icon={Flame} action={trending.length ? 'See all' : undefined} onAction={() => nav('/discover')} />
        {trending.length > 0 ? (
          <Rail>{trending.map(r => <EventRailCard key={r.event.id} event={r.event} distance={r.dist} trendScore={r.trend} />)}</Rail>
        ) : (
          <SectionEmpty message="No trending events yet tonight." />
        )}
      </section>

      {/* 4. MOST CHECKED-IN */}
      <section id="most-checked-in">
        <SectionHeader title="Most Checked-In" icon={Users} />
        {mostCheckedIn.length > 0 ? (
          <Rail>{mostCheckedIn.map(({ venue, count }) => <CheckedInCard key={venue.id} venue={venue} count={count} distance={distFor(venue)} />)}</Rail>
        ) : (
          <SectionEmpty message="No check-in activity yet." />
        )}
      </section>

      {/* 5. PEOPLE ARE POSTING NOW */}
      <section id="posting-now">
        <SectionHeader title="People Are Posting" icon={Radio} action={postsNow.length ? 'See all' : undefined} onAction={() => nav('/activity')} />
        {postsNow.length > 0 ? (
          <Rail>{postsNow.map(p => <PostNowTile key={p.id} post={p} />)}</Rail>
        ) : (
          <SectionEmpty message="No recent posts yet." />
        )}
      </section>

      {/* 6. DJS PLAYING TONIGHT */}
      <section id="djs-tonight">
        <SectionHeader title="DJs Playing Tonight" icon={Music2} />
        {djsTonight.length > 0 ? (
          <Rail>{djsTonight.map(({ artist, event, venue }, i) => <DJNowCard key={`${artist.id}-${event?.id || i}`} artist={artist} event={event} venue={venue} confirmed />)}</Rail>
        ) : (
          <SectionEmpty message="No confirmed DJ lineups yet." />
        )}
      </section>

      {/* 7. TABLES AVAILABLE */}
      <section id="tables-available">
        <SectionHeader title="Tables Available" icon={Armchair} action={tablesAvailable.length ? 'See all' : undefined} onAction={() => nav('/events')} />
        {tablesAvailable.length > 0 ? (
          <Rail>{tablesAvailable.map(e => <EventRailCard key={e.id} event={e} distance={distByEvent[e.id]} cta="table" />)}</Rail>
        ) : (
          <SectionEmpty message="No tables currently available." />
        )}
      </section>
    </div>
  );
}
