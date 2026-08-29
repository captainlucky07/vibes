import { useNavigate } from 'react-router-dom';
import { BadgeCheck } from 'lucide-react';
import { Image } from '@/components/ui/image';
import VibeBadge from '@/components/VibeBadge';
import { formatDistance } from '@/lib/nightlife';

export default function VenueCard({ venue, distance }) {
  const nav = useNavigate();
  return (
    <button onClick={() => nav(`/venue/${venue.id}`)} className="relative w-64 shrink-0 text-left rounded-2xl overflow-hidden bg-card border border-border">
      <div className="relative h-32">
        <Image src={venue.cover_url || venue.photos?.[0]} alt={venue.name} className="w-full h-full" fittingType="fill" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
        <div className="absolute top-2 right-2"><VibeBadge score={venue.vibe_score} /></div>
        <div className="absolute bottom-2 left-3 right-3">
          <div className="flex items-center gap-1.5">
            <span className="font-display font-bold text-white text-sm truncate">{venue.name}</span>
            {venue.verified && <BadgeCheck className="w-3.5 h-3.5 text-primary shrink-0" />}
          </div>
          <div className="flex items-center gap-1 text-[10px] text-white/80 mt-0.5">
            <span className="capitalize">{venue.type}</span>
            {distance != null && <><span>·</span><span>{formatDistance(distance)}</span></>}
          </div>
        </div>
      </div>
    </button>
  );
}
