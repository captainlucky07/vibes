import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getArtist } from '@/services/artists';
import { listEventArtists, getEvent } from '@/services/events';
import { Image } from '@/components/ui/image';
import FollowButton from '@/components/FollowButton';
import EmptyState from '@/components/EmptyState';
import { format, parseISO, isFuture } from 'date-fns';
import { BadgeCheck, Share2, Music2, Calendar } from 'lucide-react';

export default function ArtistProfile() {
  const { id } = useParams();
  const nav = useNavigate();
  const [artist, setArtist] = useState(null);
  const [links, setLinks] = useState([]);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const a = await getArtist(id);
        setArtist(a);
        const ea = await listEventArtists({ where: { artist_id: id }, sort: '-created_date', limit: 50 });
        const confirmed = ea.filter(x => x.status === 'confirmed');
        const evs = await Promise.all(confirmed.map(x => getEvent(x.event_id).catch(() => null)));
        setEvents(evs.filter(Boolean));
      } finally { setLoading(false); }
    })();
  }, [id]);

  if (loading) return <div className="p-8 text-center text-muted-foreground">Loading artist…</div>;
  if (!artist) return <EmptyState title="Artist not found" />;

  const upcoming = events.filter(e => isFuture(parseISO(e.start_time)));
  const past = events.filter(e => !isFuture(parseISO(e.start_time)));

  return (
    <div className="pb-6 animate-fade-in">
      <div className="relative h-44">
        <Image src={artist.cover_url || artist.photo_url} alt={artist.stage_name} className="w-full h-full" fittingType="fill" />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-transparent" />
        <button onClick={() => nav(-1)} className="absolute top-4 left-4 p-2 rounded-full bg-black/50 backdrop-blur text-white">←</button>
        <button className="absolute top-4 right-4 p-2 rounded-full bg-black/50 backdrop-blur text-white"><Share2 className="w-4 h-4" /></button>
      </div>

      <div className="px-4 -mt-12 relative flex items-end gap-3">
        <div className="w-24 h-24 rounded-full overflow-hidden border-4 border-background bg-secondary shrink-0">
          {artist.photo_url && <Image src={artist.photo_url} alt="" className="w-full h-full" fittingType="fill" />}
        </div>
        <div className="flex-1 pb-1">
          <div className="flex items-center gap-1.5">
            <h1 className="font-display font-extrabold text-xl">{artist.stage_name}</h1>
            {artist.verified && <BadgeCheck className="w-4 h-4 text-primary" />}
          </div>
          {artist.genres?.length > 0 && <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5"><Music2 className="w-3 h-3" />{artist.genres.join(' · ')}</p>}
          <p className="text-xs text-muted-foreground mt-0.5">{artist.follower_count || 0} followers</p>
        </div>
      </div>

      <div className="px-4 mt-4">
        <FollowButton targetType="artist" targetId={artist.id} />
      </div>

      {artist.bio && (
        <div className="px-4 mt-4">
          <h2 className="font-display font-bold text-sm mb-1.5">About</h2>
          <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-wrap">{artist.bio}</p>
        </div>
      )}

      <div className="px-4 mt-5">
        <h2 className="font-display font-bold text-sm mb-2 flex items-center gap-1.5"><Calendar className="w-4 h-4 text-primary" />Upcoming Events</h2>
        <div className="space-y-2">
          {upcoming.length ? upcoming.map(e => (
            <button key={e.id} onClick={() => nav(`/event/${e.id}`)} className="w-full flex gap-3 p-3 rounded-2xl bg-card border border-border text-left">
              <div className="relative w-14 h-14 rounded-xl overflow-hidden shrink-0"><Image src={e.flyer_url} alt="" className="w-full h-full" fittingType="fill" /></div>
              <div className="flex-1 min-w-0">
                <h3 className="font-semibold text-sm line-clamp-1">{e.title}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">{e.venue_name}</p>
                <p className="text-[10px] text-muted-foreground">{format(parseISO(e.start_time), 'EEE d MMM · HH:mm')}</p>
              </div>
            </button>
          )) : <EmptyState title="No upcoming events" />}
        </div>
      </div>

      {past.length > 0 && (
        <div className="px-4 mt-5">
          <h2 className="font-display font-bold text-sm mb-2 text-muted-foreground">Past Events</h2>
          <div className="space-y-2">
            {past.slice(0, 6).map(e => (
              <button key={e.id} onClick={() => nav(`/event/${e.id}`)} className="w-full flex gap-3 p-3 rounded-2xl bg-card/60 border border-border text-left opacity-70">
                <div className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0"><Image src={e.flyer_url} alt="" className="w-full h-full" fittingType="fill" /></div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-semibold text-sm line-clamp-1">{e.title}</h3>
                  <p className="text-[10px] text-muted-foreground">{e.venue_name} · {format(parseISO(e.start_time), 'd MMM yyyy')}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
