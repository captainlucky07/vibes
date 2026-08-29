import { useEffect, useState } from 'react';
import { listVenues, updateVenue } from '@/services/venues';
import { listEvents, updateEvent } from '@/services/events';
import { Image } from '@/components/ui/image';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { Loader2, Star, Calendar, Building2 } from 'lucide-react';

export default function AdminFeatured() {
  const [venues, setVenues] = useState([]);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState({});

  const load = async () => {
    setLoading(true);
    try {
      const [v, e] = await Promise.all([
        listVenues({ sort: '-created_date', limit: 100 }),
        listEvents({ sort: '-start_time', limit: 100 }),
      ]);
      setVenues(v); setEvents(e);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const toggleVenue = async (v) => {
    setBusy(b => ({ ...b, ['v' + v.id]: true }));
    try { await updateVenue(v.id, { featured: !v.featured }); await load(); }
    finally { setBusy(b => ({ ...b, ['v' + v.id]: false })); }
  };
  const toggleEvent = async (e) => {
    setBusy(b => ({ ...b, ['e' + e.id]: true }));
    try { await updateEvent(e.id, { featured: !e.featured }); await load(); }
    finally { setBusy(b => ({ ...b, ['e' + e.id]: false })); }
  };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display font-bold text-sm mb-2 flex items-center gap-1.5"><Building2 className="w-4 h-4" />Featured venues</h2>
        <div className="space-y-2">
          {venues.length ? venues.map(v => (
            <div key={v.id} className="flex items-center gap-2 p-3 rounded-xl bg-card border border-border">
              <div className="w-9 h-9 rounded-lg overflow-hidden bg-secondary shrink-0">{v.logo_url && <Image src={v.logo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
              <div className="flex-1 min-w-0"><p className="text-sm font-semibold truncate">{v.name}</p><p className="text-[10px] text-muted-foreground">{v.city} · {v.verified ? 'Verified' : 'Unverified'}</p></div>
              <button onClick={() => toggleVenue(v)} disabled={busy['v' + v.id]} className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1 ${v.featured ? 'bg-gold/20 text-gold' : 'bg-secondary/60 border border-border'}`}><Star className={`w-3 h-3 ${v.featured ? 'fill-gold' : ''}`} />{v.featured ? 'Featured' : 'Feature'}</button>
            </div>
          )) : <EmptyState title="No venues" />}
        </div>
      </div>
      <div>
        <h2 className="font-display font-bold text-sm mb-2 flex items-center gap-1.5"><Calendar className="w-4 h-4" />Featured events</h2>
        <div className="space-y-2">
          {events.length ? events.map(e => (
            <div key={e.id} className="flex items-center gap-2 p-3 rounded-xl bg-card border border-border">
              <div className="w-9 h-9 rounded-lg overflow-hidden bg-secondary shrink-0">{e.flyer_url && <Image src={e.flyer_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
              <div className="flex-1 min-w-0"><p className="text-sm font-semibold truncate">{e.title}</p><p className="text-[10px] text-muted-foreground">{e.venue_name} · {new Date(e.start_time).toLocaleDateString()}</p></div>
              <StatusPill status={e.publication_status === 'published' ? 'verified' : 'none'} />
              <button onClick={() => toggleEvent(e)} disabled={busy['e' + e.id]} className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1 ${e.featured ? 'bg-gold/20 text-gold' : 'bg-secondary/60 border border-border'}`}><Star className={`w-3 h-3 ${e.featured ? 'fill-gold' : ''}`} />{e.featured ? 'Featured' : 'Feature'}</button>
            </div>
          )) : <EmptyState title="No events" />}
        </div>
      </div>
    </div>
  );
}
