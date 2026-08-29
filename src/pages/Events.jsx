import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listEvents } from '@/services/events';
import { Image } from '@/components/ui/image';
import EmptyState from '@/components/EmptyState';
import { GENRES } from '@/lib/nightlife';
import { format, isToday, isTomorrow, isFuture, parseISO } from 'date-fns';
import { Calendar, MapPin, Clock, Ticket, ChevronRight } from 'lucide-react';

function EventRow({ event }) {
  const nav = useNavigate();
  const date = parseISO(event.start_time);
  return (
    <button onClick={() => nav(`/event/${event.id}`)} className="w-full flex gap-3 p-3 rounded-2xl bg-card border border-border hover:border-primary/40 transition-colors text-left">
      <div className="relative w-20 h-20 rounded-xl overflow-hidden shrink-0">
        <Image src={event.flyer_url} alt={event.title} className="w-full h-full" fittingType="fill" />
        {event.status === 'live' && <span className="absolute top-1 left-1 text-[9px] font-bold px-1 py-0.5 rounded bg-magenta text-white">LIVE</span>}
      </div>
      <div className="flex-1 min-w-0">
        <h3 className="font-display font-bold text-sm line-clamp-1">{event.title}</h3>
        <p className="text-xs text-muted-foreground flex items-center gap-1 mt-1"><MapPin className="w-3 h-3" />{event.venue_name}</p>
        <div className="flex items-center gap-2 mt-1.5 flex-wrap">
          <span className="text-[10px] text-muted-foreground flex items-center gap-0.5"><Calendar className="w-3 h-3" />{format(date, 'EEE d MMM')}</span>
          <span className="text-[10px] text-muted-foreground flex items-center gap-0.5"><Clock className="w-3 h-3" />{format(date, 'HH:mm')}</span>
          {event.music_genre && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-secondary/60 border border-border">{event.music_genre}</span>}
          {event.has_tickets && <span className="text-[10px] text-gold flex items-center gap-0.5"><Ticket className="w-3 h-3" />{event.price_from ? `R${event.price_from}` : 'Tickets'}</span>}
        </div>
      </div>
      <ChevronRight className="w-4 h-4 text-muted-foreground self-center" />
    </button>
  );
}

export default function Events() {
  const [events, setEvents] = useState([]);
  const [genre, setGenre] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try { setEvents(await listEvents({ sort: '-start_time', limit: 80 })); } finally { setLoading(false); }
    })();
  }, []);

  const filtered = events.filter(e => (!e.publication_status || e.publication_status === 'published') && (!genre || e.music_genre === genre));
  const today = filtered.filter(e => isToday(parseISO(e.start_time)));
  const tomorrow = filtered.filter(e => isTomorrow(parseISO(e.start_time)));
  const later = filtered.filter(e => isFuture(parseISO(e.start_time)) && !isToday(parseISO(e.start_time)) && !isTomorrow(parseISO(e.start_time)));

  return (
    <div className="pb-6 animate-fade-in">
      <div className="px-4 pt-4">
        <h1 className="font-display font-extrabold text-2xl">Events</h1>
      </div>
      <div className="flex gap-2 overflow-x-auto no-scrollbar px-4 mt-3 pb-2">
        <button onClick={() => setGenre('')} className={`shrink-0 text-xs px-3 py-1.5 rounded-full border ${!genre ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border text-muted-foreground'}`}>All</button>
        {GENRES.map(g => (
          <button key={g} onClick={() => setGenre(genre === g ? '' : g)} className={`shrink-0 text-xs px-3 py-1.5 rounded-full border ${genre === g ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border text-muted-foreground'}`}>{g}</button>
        ))}
      </div>

      {loading ? <p className="text-sm text-muted-foreground px-4">Loading…</p> : (
        <div className="px-4 space-y-5">
          {today.length > 0 && <Section label="Today">{today.map(e => <EventRow key={e.id} event={e} />)}</Section>}
          {tomorrow.length > 0 && <Section label="Tomorrow">{tomorrow.map(e => <EventRow key={e.id} event={e} />)}</Section>}
          {later.length > 0 && <Section label="Upcoming">{later.map(e => <EventRow key={e.id} event={e} />)}</Section>}
          {!filtered.length && <EmptyState title="No events" subtitle="Check back soon." />}
        </div>
      )}
    </div>
  );
}

function Section({ label, children }) {
  return (
    <div>
      <h2 className="font-display font-bold text-sm text-muted-foreground uppercase tracking-wide mb-2">{label}</h2>
      <div className="space-y-2">{children}</div>
    </div>
  );
}
