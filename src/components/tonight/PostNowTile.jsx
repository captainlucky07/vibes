import { useNavigate } from 'react-router-dom';
import { Image } from '@/components/ui/image';
import { Radio, MapPin } from 'lucide-react';

export default function PostNowTile({ post }) {
  const nav = useNavigate();
  const dest = post.event_id ? `/event/${post.event_id}` : post.venue_id ? `/venue/${post.venue_id}` : '/activity';
  return (
    <button onClick={() => nav(dest)} className="relative w-32 shrink-0 rounded-2xl overflow-hidden bg-card border border-border text-left">
      <div className="relative aspect-[3/4]">
        <Image src={post.media_url} alt="" className="w-full h-full" fittingType="fill" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 to-transparent" />
        {post.type === 'video' && (
          <span className="absolute top-2 right-2 p-1 rounded-full bg-black/50"><Radio className="w-3 h-3 text-white" /></span>
        )}
        <div className="absolute bottom-2 left-2 right-2">
          {post.venue_name && <p className="text-[10px] text-white/90 flex items-center gap-0.5 line-clamp-1"><MapPin className="w-2.5 h-2.5" />{post.venue_name}</p>}
          <p className="text-[10px] text-white/60 mt-0.5 line-clamp-1">@{post.user_name}</p>
        </div>
      </div>
    </button>
  );
}
