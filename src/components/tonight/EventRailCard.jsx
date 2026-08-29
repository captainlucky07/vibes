import { useNavigate } from 'react-router-dom';
import { Image } from '@/components/ui/image';
import { Clock, MapPin, Ticket, Armchair, Flame, Music2, QrCode } from 'lucide-react';
import { format } from 'date-fns';
import { formatDistance } from '@/lib/nightlife';
import { eventStatus } from '@/lib/tonight';

function ActionPill({ icon: Icon, label, tone, onClick }) {
  const tones = {
    primary: 'bg-primary/15 text-primary',
    gold: 'bg-gold/15 text-gold',
    emerald: 'bg-emerald-400/15 text-emerald-400',
  };
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={`flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-lg ${tones[tone]}`}
    >
      <Icon className="w-3 h-3" />{label}
    </button>
  );
}

export default function EventRailCard({ event, distance, cta, trendScore }) {
  const nav = useNavigate();
  const st = eventStatus(event);
  const date = new Date(event.start_time);
  const go = () => nav(`/event/${event.id}`);
  const canCheckIn = st === 'live' || st === 'starting_soon';

  return (
    <div onClick={go} className="relative w-64 shrink-0 text-left rounded-2xl overflow-hidden bg-card border border-border cursor-pointer hover:border-primary/40 transition-colors">
      <div className="relative h-36">
        <Image src={event.flyer_url} alt={event.title} className="w-full h-full" fittingType="fill" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
        {st === 'live' && <span className="absolute top-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-full bg-magenta text-white animate-pulse-glow">LIVE</span>}
        {st === 'starting_soon' && <span className="absolute top-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-full bg-gold text-black">SOON</span>}
        {event.featured && <span className="absolute top-2 right-2 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-black/60 text-gold backdrop-blur">SPONSORED</span>}
        {trendScore > 0 && (
          <span className="absolute bottom-2 right-2 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-black/60 text-gold backdrop-blur flex items-center gap-0.5">
            <Flame className="w-3 h-3" />{Math.round(trendScore)}
          </span>
        )}
        <div className="absolute bottom-2 left-3 right-10">
          <h3 className="font-display font-bold text-white text-sm line-clamp-1">{event.title}</h3>
          <p className="text-[10px] text-white/70 flex items-center gap-1"><MapPin className="w-3 h-3" />{event.venue_name}</p>
        </div>
      </div>
      <div className="p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[10px] text-muted-foreground flex items-center gap-1"><Clock className="w-3 h-3" />{format(date, 'HH:mm')}</span>
          <div className="flex items-center gap-1.5">
            {event.music_genre && <span className="text-[10px] text-muted-foreground flex items-center gap-1"><Music2 className="w-3 h-3" />{event.music_genre}</span>}
            {distance != null && <span className="text-[10px] text-muted-foreground">{formatDistance(distance)}</span>}
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {canCheckIn && <ActionPill icon={QrCode} label="Check in" tone="primary" onClick={go} />}
          {event.has_tickets && <ActionPill icon={Ticket} label="Ticket" tone="gold" onClick={go} />}
          {event.has_tables && <ActionPill icon={Armchair} label="Table" tone="emerald" onClick={go} />}
          {!canCheckIn && !event.has_tickets && !event.has_tables && (
            <button onClick={(e) => { e.stopPropagation(); go(); }} className="text-[10px] font-semibold px-2 py-1 rounded-lg bg-secondary/60 text-muted-foreground">View event</button>
          )}
        </div>
      </div>
    </div>
  );
}
