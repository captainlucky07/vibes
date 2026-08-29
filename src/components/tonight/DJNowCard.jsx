import { useNavigate } from 'react-router-dom';
import { Image } from '@/components/ui/image';
import { BadgeCheck, Music2, MapPin, Clock } from 'lucide-react';
import { format } from 'date-fns';

export default function DJNowCard({ artist, event, venue, confirmed }) {
  const nav = useNavigate();
  if (!artist) return null;
  return (
    <button onClick={() => nav(`/artist/${artist.id}`)} className="flex flex-col items-center w-28 shrink-0 text-center">
      <div className="relative w-20 h-20 rounded-full overflow-hidden border-2 border-primary/40">
        <Image src={artist.photo_url} alt={artist.stage_name} className="w-full h-full" fittingType="fill" />
        {confirmed && (
          <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-emerald-500 border-2 border-background flex items-center justify-center">
            <Music2 className="w-2.5 h-2.5 text-white" />
          </span>
        )}
      </div>
      <div className="flex items-center gap-0.5 mt-1.5 justify-center">
        <span className="text-xs font-semibold truncate max-w-[104px]">{artist.stage_name || 'Unknown'}</span>
        {artist.verified && <BadgeCheck className="w-3 h-3 text-primary shrink-0" />}
      </div>
      {event && <span className="text-[10px] text-foreground/80 line-clamp-1 max-w-[104px]">{event.title}</span>}
      {venue && <span className="text-[10px] text-muted-foreground flex items-center gap-0.5 line-clamp-1 max-w-[104px]"><MapPin className="w-2.5 h-2.5" />{venue.name}</span>}
      {event?.start_time && <span className="text-[10px] text-muted-foreground flex items-center gap-0.5"><Clock className="w-2.5 h-2.5" />{format(new Date(event.start_time), 'HH:mm')}</span>}
    </button>
  );
}
