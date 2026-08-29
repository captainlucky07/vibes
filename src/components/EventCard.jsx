import { useNavigate } from 'react-router-dom';
import { Calendar, Clock, MapPin, Ticket } from 'lucide-react';
import { Image } from '@/components/ui/image';
import { format } from 'date-fns';

export default function EventCard({ event }) {
  const nav = useNavigate();
  const date = new Date(event.start_time);
  return (
    <button onClick={() => nav(`/event/${event.id}`)} className="relative w-72 shrink-0 text-left rounded-2xl overflow-hidden bg-card border border-border">
      <div className="relative h-40">
        <Image src={event.flyer_url} alt={event.title} className="w-full h-full" fittingType="fill" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
        {event.status === 'live' && <span className="absolute top-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-full bg-magenta text-white animate-pulse-glow">LIVE</span>}
        <div className="absolute bottom-2 left-3 right-3">
          <div className="text-[10px] text-white/80 flex items-center gap-1"><Calendar className="w-3 h-3" />{format(date, 'EEE d MMM')}</div>
          <h3 className="font-display font-bold text-white text-sm mt-0.5 line-clamp-1">{event.title}</h3>
          <div className="text-[10px] text-white/70 mt-0.5 flex items-center gap-1"><MapPin className="w-3 h-3" />{event.venue_name}</div>
        </div>
      </div>
      <div className="p-2.5 flex items-center justify-between">
        <span className="text-[10px] text-muted-foreground flex items-center gap-1"><Clock className="w-3 h-3" />{format(date, 'HH:mm')}</span>
        <div className="flex items-center gap-1.5">
          {event.music_genre && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-secondary/60 border border-border">{event.music_genre}</span>}
          {event.has_tickets && <span className="text-[10px] flex items-center gap-0.5 text-gold"><Ticket className="w-3 h-3" />Tickets</span>}
        </div>
      </div>
    </button>
  );
}
