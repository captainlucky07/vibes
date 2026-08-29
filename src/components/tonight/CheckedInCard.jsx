import { useNavigate } from 'react-router-dom';
import { Image } from '@/components/ui/image';
import { Users, BadgeCheck } from 'lucide-react';
import { formatDistance } from '@/lib/nightlife';

export default function CheckedInCard({ venue, count, distance }) {
  const nav = useNavigate();
  return (
    <button onClick={() => nav(`/venue/${venue.id}`)} className="relative w-56 shrink-0 text-left rounded-2xl overflow-hidden bg-card border border-border">
      <div className="relative h-28">
        <Image src={venue.cover_url || venue.photos?.[0]} alt={venue.name} className="w-full h-full" fittingType="fill" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
        <div className="absolute top-2 left-2 px-2 py-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center gap-1">
          <Users className="w-3 h-3" />{count}
        </div>
        <div className="absolute bottom-2 left-3 right-3">
          <div className="flex items-center gap-1">
            <span className="font-display font-bold text-white text-sm truncate">{venue.name}</span>
            {venue.verified && <BadgeCheck className="w-3.5 h-3.5 text-primary shrink-0" />}
          </div>
          <p className="text-[10px] text-white/70 capitalize">{venue.type}{distance != null ? ` · ${formatDistance(distance)}` : ''}</p>
        </div>
      </div>
    </button>
  );
}
