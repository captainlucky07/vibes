import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listVenues } from '@/services/venues';
import { listEvents } from '@/services/events';
import { listArtists } from '@/services/artists';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import VibeBadge from '@/components/VibeBadge';
import EventCard from '@/components/EventCard';
import ArtistCard from '@/components/ArtistCard';
import EmptyState from '@/components/EmptyState';
import { GENRES } from '@/lib/nightlife';
import { Search, BadgeCheck } from 'lucide-react';

const TABS = ['All', 'Venues', 'Events', 'DJs', 'Promoters'];
const QUICK = ['Open now', 'Trending', 'Has tickets', 'Has tables'];

function VenueTile({ v }) {
  const nav = useNavigate();
  return (
    <button onClick={() => nav(`/venue/${v.id}`)} className="relative rounded-2xl overflow-hidden h-40 text-left">
      <Image src={v.cover_url || v.photos?.[0]} alt={v.name} className="w-full h-full" fittingType="fill" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 to-transparent" />
      <div className="absolute top-2 right-2"><VibeBadge score={v.vibe_score} /></div>
      <div className="absolute bottom-2 left-3 right-3">
        <div className="flex items-center gap-1"><span className="font-display font-bold text-white text-sm truncate">{v.name}</span>{v.verified && <BadgeCheck className="w-3.5 h-3.5 text-primary" />}</div>
        <span className="text-[10px] text-white/70 capitalize">{v.type} · {v.city}</span>
      </div>
    </button>
  );
}

export default function Discover() {
  const { user } = useCurrentUser();
  const [tab, setTab] = useState('All');
  const [q, setQ] = useState('');
  const [genre, setGenre] = useState('');
  const [filters, setFilters] = useState({});
  const [venues, setVenues] = useState([]);
  const [events, setEvents] = useState([]);
  const [artists, setArtists] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [v, e, a] = await Promise.all([
          listVenues({ sort: '-vibe_score', limit: 80 }),
          listEvents({ sort: '-start_time', limit: 80 }),
          listArtists({ sort: '-follower_count', limit: 40 }),
        ]);
        setVenues(v); setEvents(e); setArtists(a);
      } finally { setLoading(false); }
    })();
  }, []);

  const city = user?.city || 'Pretoria';
  const ql = q.toLowerCase();
  const fVenues = venues.filter(v => (!v.city || v.city === city) && (!ql || v.name.toLowerCase().includes(ql)) && (!filters['Trending'] || (v.vibe_score || 0) >= 65) && (!filters['Has tables'] || v.type === 'club'));
  const fEvents = events.filter(e => (!e.publication_status || e.publication_status === 'published') && (!ql || e.title.toLowerCase().includes(ql)) && (!genre || e.music_genre === genre) && (!filters['Has tickets'] || e.has_tickets) && (!filters['Open now'] || e.status === 'live'));
  const fArtists = artists.filter(a => (!ql || a.stage_name.toLowerCase().includes(ql)) && (!genre || a.genres?.includes(genre)));
  const toggle = f => setFilters(s => ({ ...s, [f]: !s[f] }));

  return (
    <div className="pb-6 animate-fade-in">
      <div className="px-4 pt-4 sticky top-14 z-20 bg-background/90 backdrop-blur-xl pb-3">
        <h1 className="font-display font-extrabold text-2xl mb-3">Discover</h1>
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search venues, events, DJs…" className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary" />
        </div>
        <div className="flex gap-2 overflow-x-auto no-scrollbar mt-3">
          {QUICK.map(f => (
            <button key={f} onClick={() => toggle(f)} className={`shrink-0 text-xs px-3 py-1.5 rounded-full border transition-colors ${filters[f] ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border text-muted-foreground'}`}>{f}</button>
          ))}
        </div>
        <div className="flex gap-2 overflow-x-auto no-scrollbar mt-2">
          <button onClick={() => setGenre('')} className={`shrink-0 text-xs px-3 py-1 rounded-full border ${!genre ? 'bg-primary/20 border-primary text-primary' : 'bg-secondary/40 border-border text-muted-foreground'}`}>All genres</button>
          {GENRES.map(g => (
            <button key={g} onClick={() => setGenre(genre === g ? '' : g)} className={`shrink-0 text-xs px-3 py-1 rounded-full border ${genre === g ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/40 border-border text-muted-foreground'}`}>{g}</button>
          ))}
        </div>
      </div>

      <div className="flex gap-1 px-4 mt-2 border-b border-border">
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)} className={`px-3 py-2 text-sm font-medium border-b-2 transition-colors ${tab === t ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground'}`}>{t}</button>
        ))}
      </div>

      <div className="px-4 mt-4">
        {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <>
            {(tab === 'All' || tab === 'Venues') && (
              <div className="grid grid-cols-2 gap-3 mb-6">
                {fVenues.length ? fVenues.map(v => <VenueTile key={v.id} v={v} />) : (tab === 'Venues' && <EmptyState title="No venues found" subtitle="Try a different filter." />)}
              </div>
            )}
            {(tab === 'All' || tab === 'Events') && (
              <div className="mb-6">
                <div className="flex gap-3 overflow-x-auto no-scrollbar pb-2">
                  {fEvents.length ? fEvents.map(e => <EventCard key={e.id} event={e} />) : (tab === 'Events' && <EmptyState title="No events found" />)}
                </div>
              </div>
            )}
            {(tab === 'All' || tab === 'DJs') && (
              <div className="mb-6">
                <div className="flex gap-3 overflow-x-auto no-scrollbar pb-2">
                  {fArtists.length ? fArtists.map(a => <ArtistCard key={a.id} artist={a} />) : (tab === 'DJs' && <EmptyState title="No DJs found" />)}
                </div>
              </div>
            )}
            {tab === 'Promoters' && <EmptyState title="Promoters coming in Phase 2" subtitle="Promoter dashboards arrive with ticketing." />}
          </>
        )}
      </div>
    </div>
  );
}
