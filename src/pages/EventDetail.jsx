import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getEvent, updateEvent, listEventArtists } from '@/services/events';
import { getVenue } from '@/services/venues';
import { getArtist } from '@/services/artists';
import { listCheckIns } from '@/services/checkins';
import { Image } from '@/components/ui/image';
import FollowButton from '@/components/FollowButton';
import CheckInButton from '@/components/CheckInButton';
import EmptyState from '@/components/EmptyState';
import { toast } from '@/components/ui/use-toast';
import { format, parseISO } from 'date-fns';
import { BadgeCheck, MapPin, Clock, Share2, Ticket, Calendar, Music2, User, CheckCircle2, Circle, AlertCircle, Navigation, Armchair, Users } from 'lucide-react';
import { eventStatus } from '@/lib/tonight';

export default function EventDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const [event, setEvent] = useState(null);
  const [venue, setVenue] = useState(null);
  const [lineup, setLineup] = useState([]);
  const [artists, setArtists] = useState([]);
  const [checkInCount, setCheckInCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const viewed = useRef(false);

  useEffect(() => {
    (async () => {
      try {
        const ev = await getEvent(id);
        setEvent(ev);
        const [v, ea, ci] = await Promise.all([
          ev.venue_id ? getVenue(ev.venue_id).catch(() => null) : null,
          listEventArtists({ where: { event_id: id }, sort: '-created_date', limit: 30 }),
          listCheckIns({ where: { event_id: id }, sort: '-created_date', limit: 50 }),
        ]);
        setVenue(v); setLineup(ea); setCheckInCount(ci.length);
        const aIds = [...new Set(ea.map(x => x.artist_id))];
        const a = await Promise.all(aIds.map(aid => getArtist(aid).catch(() => null)));
        setArtists(a.filter(Boolean));
        // Count a real view once per visit.
        if (!viewed.current && ev) {
          viewed.current = true;
          updateEvent(id, { views: (ev.views || 0) + 1 }).catch(() => {});
        }
      } finally { setLoading(false); }
    })();
  }, [id]);

  if (loading) return <div className="p-8 text-center text-muted-foreground">Loading event…</div>;
  if (!event) return <EmptyState title="Event not found" />;

  const date = parseISO(event.start_time);
  const endDate = event.end_time ? parseISO(event.end_time) : null;
  const st = eventStatus(event);
  const statusBadge = {
    live: { label: 'LIVE NOW', cls: 'bg-magenta text-white animate-pulse-glow' },
    starting_soon: { label: 'STARTING SOON', cls: 'bg-gold text-black' },
    ended: { label: 'ENDED', cls: 'bg-secondary text-muted-foreground' },
    cancelled: { label: 'CANCELLED', cls: 'bg-destructive text-white' },
    scheduled: { label: 'SCHEDULED', cls: 'bg-primary text-primary-foreground' },
  }[st] || { label: st, cls: 'bg-secondary' };

  const share = async () => {
    const url = window.location.href;
    if (navigator.share) {
      try { await navigator.share({ title: event.title, text: `${event.title} at ${event.venue_name}`, url }); } catch {}
    } else {
      navigator.clipboard?.writeText(url);
      toast({ title: 'Link copied' });
    }
  };

  const directions = () => {
    if (venue?.lat && venue?.lng) window.open(`https://www.google.com/maps/dir/?api=1&destination=${venue.lat},${venue.lng}`, '_blank');
    else if (venue?.address) window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venue.address)}`, '_blank');
  };

  const canCheckIn = st === 'live' || st === 'starting_soon';

  return (
    <div className="pb-6 animate-fade-in">
      <div className="relative h-72">
        <Image src={event.flyer_url} alt={event.title} className="w-full h-full" fittingType="fill" />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/30 to-transparent" />
        <button onClick={() => nav(-1)} className="absolute top-4 left-4 p-2 rounded-full bg-black/50 backdrop-blur text-white">←</button>
        <button onClick={share} className="absolute top-4 right-4 p-2 rounded-full bg-black/50 backdrop-blur text-white"><Share2 className="w-4 h-4" /></button>
        <div className="absolute top-4 left-1/2 -translate-x-1/2"><span className={`text-[10px] font-bold px-3 py-1 rounded-full ${statusBadge.cls}`}>{statusBadge.label}</span></div>
      </div>

      <div className="px-4 -mt-6 relative">
        <h1 className="font-display font-extrabold text-2xl leading-tight">{event.title}</h1>
        <div className="flex items-center gap-3 mt-2 text-sm text-muted-foreground flex-wrap">
          <span className="flex items-center gap-1"><Calendar className="w-3.5 h-3.5" />{format(date, 'EEE d MMM')}</span>
          <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{format(date, 'HH:mm')}{endDate && `–${format(endDate, 'HH:mm')}`}</span>
          {event.music_genre && <span className="flex items-center gap-1"><Music2 className="w-3.5 h-3.5" />{event.music_genre}</span>}
          {event.age_restriction && <span className="text-[10px] px-2 py-0.5 rounded-full bg-secondary/60 border border-border">{event.age_restriction}</span>}
        </div>

        {event.description && (
          <div className="mt-4">
            <h2 className="font-display font-bold text-sm mb-1.5">About</h2>
            <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-wrap">{event.description}</p>
          </div>
        )}

        {venue && (
          <button onClick={() => nav(`/venue/${venue.id}`)} className="w-full flex items-center gap-3 mt-4 p-3 rounded-2xl bg-card border border-border hover:border-primary/40 transition-colors text-left">
            <div className="w-12 h-12 rounded-xl overflow-hidden bg-secondary shrink-0">{venue.logo_url && <Image src={venue.logo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1"><span className="font-semibold text-sm truncate">{venue.name}</span>{venue.verified && <BadgeCheck className="w-3.5 h-3.5 text-primary" />}</div>
              <p className="text-xs text-muted-foreground flex items-center gap-1"><MapPin className="w-3 h-3" />{venue.address || venue.city}</p>
            </div>
            <span className="text-xs text-primary">View</span>
          </button>
        )}

        {/* Quick actions */}
        <div className="grid grid-cols-2 gap-2 mt-4">
          {venue && (
            <FollowButton targetType="venue" targetId={venue.id} size="default" label="Follow venue" customVariant="outline" />
          )}
          <button onClick={directions} className="flex items-center justify-center gap-1.5 h-10 rounded-xl border border-border text-sm font-medium hover:bg-secondary/60 transition-colors">
            <Navigation className="w-4 h-4" /> Directions
          </button>
        </div>

        {/* Check-in */}
        {venue && (
          <div className="mt-4 p-3 rounded-2xl bg-card border border-border">
            <div className="flex items-center justify-between mb-2">
              <h2 className="font-display font-bold text-sm flex items-center gap-1.5"><Users className="w-4 h-4 text-primary" />Check in</h2>
              {checkInCount > 0 && <span className="text-[10px] text-muted-foreground">{checkInCount} checked in</span>}
            </div>
            {canCheckIn ? (
              <CheckInButton venueId={venue.id} venueName={venue.name} eventId={event.id} eventName={event.title} />
            ) : (
              <p className="text-xs text-muted-foreground">Check-in opens when the event is live or starting soon.</p>
            )}
          </div>
        )}

        {/* Lineup */}
        <div className="mt-5">
          <h2 className="font-display font-bold text-sm mb-2">Lineup</h2>
          <div className="space-y-2">
            {lineup.length ? lineup.map(la => {
              const artist = artists.find(a => a.id === la.artist_id);
              return (
                <button key={la.id} onClick={() => artist && nav(`/artist/${artist.id}`)} className="w-full flex items-center gap-3 p-2.5 rounded-xl bg-card border border-border hover:border-primary/40 transition-colors text-left">
                  <div className="w-10 h-10 rounded-full overflow-hidden bg-secondary shrink-0">{artist?.photo_url && <Image src={artist.photo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1"><span className="text-sm font-semibold truncate">{la.artist_name || artist?.stage_name}</span>{artist?.verified && <BadgeCheck className="w-3 h-3 text-primary" />}</div>
                    <p className="text-[10px] text-muted-foreground">{artist?.genres?.join(', ')}</p>
                  </div>
                  {la.status === 'confirmed' ? <span className="text-[10px] flex items-center gap-0.5 text-emerald-400"><CheckCircle2 className="w-3 h-3" />Confirmed</span>
                    : la.status === 'declined' ? <span className="text-[10px] flex items-center gap-0.5 text-destructive"><AlertCircle className="w-3 h-3" />Declined</span>
                    : <span className="text-[10px] flex items-center gap-0.5 text-muted-foreground"><Circle className="w-3 h-3" />Pending</span>}
                </button>
              );
            }) : <EmptyState title="No lineup announced yet" subtitle="DJs will appear here once confirmed." />}
          </div>
        </div>

        {/* Hosts / promoters */}
        {event.hosts && (
          <div className="mt-4 p-3 rounded-2xl bg-card border border-border">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wide flex items-center gap-1"><User className="w-3 h-3" />Hosts / Promoters</p>
            <p className="text-sm font-semibold mt-1">{event.hosts}</p>
          </div>
        )}

        {/* Tickets & Tables */}
        <div className="grid grid-cols-2 gap-2 mt-4">
          <div className="p-3 rounded-2xl bg-card border border-border">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wide flex items-center gap-1"><Ticket className="w-3 h-3" />Tickets</p>
            <p className="text-sm font-semibold mt-1">{event.has_tickets ? (event.price_from ? `From R${event.price_from}` : 'Available') : 'Coming soon'}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5">{event.ticket_info || (event.has_tickets ? 'Tap for details' : 'On-platform ticketing launches soon')}</p>
            {event.has_tickets && (
              <button className="w-full mt-2 py-1.5 rounded-lg bg-gold text-black text-xs font-bold flex items-center justify-center gap-1"><Ticket className="w-3 h-3" />Get tickets</button>
            )}
          </div>
          <div className="p-3 rounded-2xl bg-card border border-border">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wide flex items-center gap-1"><Armchair className="w-3 h-3" />Tables</p>
            <p className="text-sm font-semibold mt-1">{event.has_tables ? 'Available' : 'Coming soon'}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5">{event.table_info || (event.has_tables ? 'Tap for details' : 'Table booking launches soon')}</p>
            {event.has_tables && (
              <button onClick={() => venue && nav(`/venue/${venue.id}`)} className="w-full mt-2 py-1.5 rounded-lg bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1"><Armchair className="w-3 h-3" />Book table</button>
            )}
          </div>
        </div>

        {/* Location & contact */}
        {venue && (
          <div className="mt-4 p-3 rounded-2xl bg-card border border-border">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wide flex items-center gap-1"><MapPin className="w-3 h-3" />Location</p>
            <p className="text-sm font-semibold mt-1">{venue.address || venue.city}</p>
            {event.contact_info && <p className="text-[10px] text-muted-foreground mt-1">Contact: {event.contact_info}</p>}
            <button onClick={directions} className="w-full mt-2 py-2 rounded-lg bg-secondary/60 border border-border text-xs font-medium flex items-center justify-center gap-1.5"><Navigation className="w-3.5 h-3.5" />Get directions</button>
          </div>
        )}

        <div className="mt-5">
          <FollowButton targetType="event" targetId={event.id} label="Save event" size="lg" customVariant="default" />
        </div>
      </div>
    </div>
  );
}
