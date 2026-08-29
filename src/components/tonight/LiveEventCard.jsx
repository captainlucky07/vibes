import { useNavigate } from 'react-router-dom';
import { Image } from '@/components/ui/image';
import { Radio, MapPin, Music2, Ticket, Users, Armchair, Clock, QrCode } from 'lucide-react';
import { format } from 'date-fns';
import { formatDistance } from '@/lib/nightlife';

// Quick actions navigate to the event detail page, which hosts the real
// check-in / ticket / table flows. Only supported actions are shown.
function ActionPill({ icon: Icon, label, tone, onClick }) {
  const tones = {
    primary: 'bg-primary/15 text-primary',
    gold: 'bg-gold/15 text-gold',
    emerald: 'bg-emerald-400/15 text-emerald-400',
    muted: 'bg-secondary/60 text-muted-foreground',
  };
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={`flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-lg ${tones[tone] || tones.muted}`}
    >
      <Icon className="w-3 h-3" />{label}
    </button>
  );
}

export default function LiveEventCard({ event, distance, djs, checkInCount, postCount }) {
  const nav = useNavigate();
  const djNames = (djs || []).map(d => typeof d === 'string' ? d : d.name).filter(Boolean).slice(0, 3);
  const go = () => nav(`/event/${event.id}`);

  return (
    <div
      onClick={go}
      className="relative w-[20rem] shrink-0 text-left rounded-3xl overflow-hidden bg-card border border-magenta/30 animate-slide-up cursor-pointer hover:border-magenta/50 transition-colors"
    >
      <div className="relative h-40">
        <Image src={event.flyer_url} alt={event.title} className="w-full h-full" fittingType="fill" />
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/40 to-transparent" />
        <div className="absolute top-2.5 left-2.5 flex gap-1.5">
          <span className="text-[10px] font-bold px-2 py-1 rounded-full bg-magenta text-white flex items-center gap-1 animate-pulse-glow">
            <Radio className="w-3 h-3" />LIVE NOW
          </span>
          {event.featured && (
            <span className="text-[10px] font-bold px-2 py-1 rounded-full bg-black/60 text-gold backdrop-blur">SPONSORED</span>
          )}
        </div>
        <div className="absolute bottom-2.5 left-3 right-3">
          <h3 className="font-display font-extrabold text-white text-base leading-tight line-clamp-1">{event.title}</h3>
          <p className="text-white/80 text-[11px] mt-0.5 flex items-center gap-1">
            <MapPin className="w-3 h-3" />{event.venue_name}
            {distance != null && <span>· {formatDistance(distance)}</span>}
          </p>
        </div>
      </div>
      <div className="p-3 space-y-2.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] text-muted-foreground flex items-center gap-1"><Clock className="w-3 h-3" />{format(new Date(event.start_time), 'HH:mm')}</span>
          {event.music_genre && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-primary/15 text-primary flex items-center gap-1">
              <Music2 className="w-3 h-3" />{event.music_genre}
            </span>
          )}
        </div>
        {djNames.length > 0 && (
          <div className="flex items-center gap-1 text-[10px]">
            <span className="text-muted-foreground shrink-0">DJs</span>
            <span className="font-medium truncate">{djNames.join(' · ')}</span>
          </div>
        )}
        {(checkInCount > 0 || postCount > 0) && (
          <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
            {checkInCount > 0 && <span className="flex items-center gap-1"><Users className="w-3 h-3" />{checkInCount} checked in</span>}
            {postCount > 0 && <span className="flex items-center gap-1"><Radio className="w-3 h-3" />{postCount} posts</span>}
          </div>
        )}
        <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
          <ActionPill icon={QrCode} label="Check in" tone="primary" onClick={go} />
          {event.has_tickets && <ActionPill icon={Ticket} label="Ticket" tone="gold" onClick={go} />}
          {event.has_tables && <ActionPill icon={Armchair} label="Table" tone="emerald" onClick={go} />}
        </div>
      </div>
    </div>
  );
}
