import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getVenue } from '@/services/venues';
import { listEvents } from '@/services/events';
import { listPosts } from '@/services/posts';
import { listReviews } from '@/services/reviews';
import { listPromotions } from '@/services/promotions';
import { Image } from '@/components/ui/image';
import VibeBadge from '@/components/VibeBadge';
import FollowButton from '@/components/FollowButton';
import CheckInButton from '@/components/CheckInButton';
import EmptyState from '@/components/EmptyState';
import { format, parseISO } from 'date-fns';
import { BadgeCheck, MapPin, Clock, Phone, Mail, Share2, Ticket, Star } from 'lucide-react';

const TABS = ['About', 'Events', 'Media', 'Reviews', 'Offers'];

export default function VenueProfile() {
  const { id } = useParams();
  const nav = useNavigate();
  const [venue, setVenue] = useState(null);
  const [events, setEvents] = useState([]);
  const [posts, setPosts] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [promos, setPromos] = useState([]);
  const [tab, setTab] = useState('About');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const v = await getVenue(id);
        setVenue(v);
        const [e, p, r, pr] = await Promise.all([
          listEvents({ where: { venue_id: id }, sort: '-start_time', limit: 30 }),
          listPosts({ where: { venue_id: id, status: 'active' }, sort: '-created_date', limit: 30 }),
          listReviews({ where: { venue_id: id, status: 'active' }, sort: '-created_date', limit: 30 }),
          listPromotions({ where: { venue_id: id, status: 'active' }, sort: '-created_date', limit: 30 }),
        ]);
        setEvents(e); setPosts(p); setReviews(r); setPromos(pr);
      } finally { setLoading(false); }
    })();
  }, [id]);

  if (loading) return <div className="p-8 text-center text-muted-foreground">Loading venue…</div>;
  if (!venue) return <EmptyState title="Venue not found" />;

  const avgRating = reviews.length ? (reviews.reduce((s, r) => s + (r.rating || 0), 0) / reviews.length).toFixed(1) : null;
  const upcoming = events.filter(e => (!e.publication_status || e.publication_status === 'published') && new Date(e.start_time) >= new Date(new Date().setHours(0, 0, 0, 0)));

  return (
    <div className="pb-6 animate-fade-in">
      <div className="relative h-52">
        <Image src={venue.cover_url || venue.photos?.[0]} alt={venue.name} className="w-full h-full" fittingType="fill" />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-transparent" />
        <button onClick={() => nav(-1)} className="absolute top-4 left-4 p-2 rounded-full bg-black/50 backdrop-blur text-white">←</button>
        <button onClick={() => setNotice('Sharing coming soon')} className="absolute top-4 right-4 p-2 rounded-full bg-black/50 backdrop-blur text-white"><Share2 className="w-4 h-4" /></button>
      </div>

      <div className="px-4 -mt-8 relative">
        <div className="flex items-end gap-3">
          <div className="w-16 h-16 rounded-2xl overflow-hidden border-4 border-background bg-secondary shrink-0">
            {venue.logo_url && <Image src={venue.logo_url} alt="" className="w-full h-full" fittingType="fill" />}
          </div>
          <div className="flex-1 pb-1">
            <div className="flex items-center gap-1.5">
              <h1 className="font-display font-extrabold text-xl">{venue.name}</h1>
              {venue.verified && <BadgeCheck className="w-4 h-4 text-primary" />}
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
              <span className="capitalize">{venue.type}</span>
              <span>·</span>
              <span>{venue.city}</span>
              {avgRating && <><span>·</span><span className="flex items-center gap-0.5 text-gold"><Star className="w-3 h-3 fill-gold" />{avgRating}</span></>}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 mt-3">
          <VibeBadge score={venue.vibe_score} size="md" />
          <span className="text-xs text-muted-foreground">{venue.follower_count || 0} followers</span>
          <div className="flex-1" />
          <FollowButton targetType="venue" targetId={venue.id} />
        </div>

        <div className="grid grid-cols-2 gap-2 mt-4">
          <CheckInButton venueId={venue.id} venueName={venue.name} />
          <button onClick={() => setNotice('Table booking launches in Phase 2')} className="py-2.5 rounded-xl bg-secondary/60 border border-border text-sm font-semibold flex items-center justify-center gap-1.5"><Ticket className="w-4 h-4" /> Book a table</button>
        </div>
        {notice && <p className="text-xs text-gold mt-2 text-center">{notice}</p>}

        <div className="flex gap-1 mt-5 border-b border-border overflow-x-auto no-scrollbar">
          {TABS.map(t => (
            <button key={t} onClick={() => setTab(t)} className={`shrink-0 px-3 py-2 text-sm font-medium border-b-2 transition-colors ${tab === t ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground'}`}>{t}</button>
          ))}
        </div>

        <div className="mt-4">
          {tab === 'About' && (
            <div className="space-y-3 text-sm">
              <p className="text-muted-foreground leading-relaxed">{venue.description || 'No description yet.'}</p>
              <div className="flex items-start gap-2"><MapPin className="w-4 h-4 text-primary mt-0.5" /><span>{venue.address || `${venue.city}`}</span></div>
              {venue.phone && <div className="flex items-center gap-2"><Phone className="w-4 h-4 text-primary" /><span>{venue.phone}</span></div>}
              {venue.email && <div className="flex items-center gap-2"><Mail className="w-4 h-4 text-primary" /><span>{venue.email}</span></div>}
              {venue.hours && <div className="flex items-center gap-2"><Clock className="w-4 h-4 text-primary" /><span>{JSON.stringify(venue.hours)}</span></div>}
            </div>
          )}
          {tab === 'Events' && (
            <div className="space-y-3">
              {upcoming.length ? upcoming.map(e => (
                <button key={e.id} onClick={() => nav(`/event/${e.id}`)} className="w-full flex gap-3 p-3 rounded-2xl bg-card border border-border text-left">
                  <div className="relative w-16 h-16 rounded-xl overflow-hidden shrink-0"><Image src={e.flyer_url} alt="" className="w-full h-full" fittingType="fill" /></div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-display font-bold text-sm line-clamp-1">{e.title}</h3>
                    <p className="text-xs text-muted-foreground mt-1">{format(parseISO(e.start_time), 'EEE d MMM · HH:mm')}</p>
                    {e.music_genre && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-secondary/60 border border-border mt-1 inline-block">{e.music_genre}</span>}
                  </div>
                </button>
              )) : <EmptyState title="No upcoming events" />}
            </div>
          )}
          {tab === 'Media' && (
            <div className="grid grid-cols-3 gap-1.5">
              {posts.length ? posts.map(p => <div key={p.id} className="aspect-square rounded-xl overflow-hidden bg-secondary">{p.media_url && <Image src={p.media_url} alt="" className="w-full h-full" fittingType="fill" />}</div>) : <EmptyState title="No media yet" />}
            </div>
          )}
          {tab === 'Reviews' && (
            <div className="space-y-2">
              {reviews.length ? reviews.map(r => (
                <div key={r.id} className="p-3 rounded-xl bg-card border border-border">
                  <div className="flex items-center gap-1 text-gold mb-1">{Array.from({ length: 5 }).map((_, i) => <Star key={i} className={`w-3 h-3 ${i < r.rating ? 'fill-gold' : 'opacity-30'}`} />)}</div>
                  <p className="text-sm">{r.text}</p>
                  <p className="text-[10px] text-muted-foreground mt-1">{r.user_name}</p>
                </div>
              )) : <EmptyState title="No reviews yet" subtitle="Reviews open in Phase 2." />}
            </div>
          )}
          {tab === 'Offers' && (
            <div className="space-y-2">
              {promos.length ? promos.map(p => (
                <div key={p.id} className="p-3 rounded-xl bg-gradient-to-r from-gold/10 to-transparent border border-gold/30">
                  <p className="font-semibold text-sm">{p.title}</p>
                  {p.description && <p className="text-xs text-muted-foreground mt-0.5">{p.description}</p>}
                  {p.valid_until && <p className="text-[10px] text-gold mt-1">Valid until {format(parseISO(p.valid_until), 'd MMM')}</p>}
                </div>
              )) : <EmptyState title="No active offers" />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
