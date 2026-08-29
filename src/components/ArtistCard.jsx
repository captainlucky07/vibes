import { useNavigate } from 'react-router-dom';
import { BadgeCheck } from 'lucide-react';
import { Image } from '@/components/ui/image';

export default function ArtistCard({ artist }) {
  const nav = useNavigate();
  return (
    <button onClick={() => nav(`/artist/${artist.id}`)} className="flex flex-col items-center w-24 shrink-0">
      <div className="relative w-20 h-20 rounded-full overflow-hidden border-2 border-primary/40">
        <Image src={artist.photo_url} alt={artist.stage_name} className="w-full h-full" fittingType="fill" />
      </div>
      <div className="flex items-center gap-0.5 mt-1.5 text-center">
        <span className="text-xs font-semibold truncate max-w-[88px]">{artist.stage_name}</span>
        {artist.verified && <BadgeCheck className="w-3 h-3 text-primary shrink-0" />}
      </div>
      <span className="text-[10px] text-muted-foreground truncate max-w-[88px]">{artist.genres?.[0]}</span>
    </button>
  );
}
