import { useEffect, useState } from 'react';
import { listEvents, updateEvent, createEvent, listEventArtists, createEventArtist } from '@/services/events';
import { listArtists } from '@/services/artists';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import EventEditor from '@/components/business/EventEditor';
import { Plus, Pencil, Copy, Eye, EyeOff, Ban, Search, Check, X, ChevronDown, Music2 } from 'lucide-react';

export default function BizEvents({ venue }) {
  const { user } = useCurrentUser();
  const [events, setEvents] = useState([]);
  const [artists, setArtists] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [lineups, setLineups] = useState({});
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState({});

  const load = async () => {
    setLoading(true);
    try {
      const [e, a] = await Promise.all([
        listEvents({ where: { venue_id: venue.id }, sort: '-start_time', limit: 100 }),
        listArtists({ sort: '-created_date', limit: 200 }),
      ]);
      setEvents(e); setArtists(a);
      const ls = {};
      await Promise.all(e.map(async ev => { ls[ev.id] = await listEventArtists({ where: { event_id: ev.id }, sort: '-created_date', limit: 30 }); }));
      setLineups(ls);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [venue.id]);

  const canPublish = venue.verified;

  const setStatus = async (ev, publication_status) => {
    setBusy(b => ({ ...b, [ev.id]: true }));
    try { await updateEvent(ev.id, { publication_status }); await load(); }
    finally { setBusy(b => ({ ...b, [ev.id]: false })); }
  };
  const duplicate = async (ev) => {
    const { id, created_date, updated_date, created_by_id, ...rest } = ev;
    await createEvent({ ...rest, title: `${ev.title} (copy)`, publication_status: 'draft', views: 0, saves: 0, shares: 0 });
    await load();
  };
  const sendRequest = async (ev, artist) => {
    setBusy(b => ({ ...b, [`req-${ev.id}`]: true }));
    try {
      await createEventArtist({ event_id: ev.id, artist_id: artist.id, artist_name: artist.stage_name, status: 'pending', role: 'performer', requested_at: new Date().toISOString() });
      await load();
    } finally { setBusy(b => ({ ...b, [`req-${ev.id}`]: false })); }
  };

  const filteredArtists = artists.filter(a => !q || a.stage_name?.toLowerCase().includes(q.toLowerCase()));

  if (loading) return <p className="text-sm text-muted-foreground">Loading events…</p>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-display font-bold text-sm">Your events</h2>
        <button onClick={() => setCreating(true)} className="text-xs flex items-center gap-1 text-primary font-semibold"><Plus className="w-3.5 h-3.5" />Add event</button>
      </div>
      {!canPublish && <p className="text-[11px] text-gold p-2 rounded-lg bg-gold/10 border border-gold/30">Get verified to publish events publicly. You can create drafts now.</p>}

      {events.length ? events.map(ev => (
        <div key={ev.id} className="rounded-2xl bg-card border border-border overflow-hidden">
          <div className="flex gap-3 p-3">
            <div className="w-14 h-14 rounded-xl overflow-hidden bg-secondary shrink-0">{ev.flyer_url && <Image src={ev.flyer_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold text-sm line-clamp-1">{ev.title}</h3>
              <p className="text-[10px] text-muted-foreground">{new Date(ev.start_time).toLocaleString()}</p>
              <div className="flex items-center gap-1.5 mt-1">
                <StatusPill status={ev.publication_status === 'published' ? 'verified' : ev.publication_status === 'draft' ? 'none' : ev.publication_status} />
                <span className="text-[10px] text-muted-foreground">{(lineups[ev.id] || []).filter(l => l.status === 'confirmed').length} confirmed</span>
              </div>
            </div>
            <button onClick={() => setExpanded(expanded === ev.id ? null : ev.id)} className="p-2 rounded-full bg-secondary/60"><ChevronDown className={`w-4 h-4 transition-transform ${expanded === ev.id ? 'rotate-180' : ''}`} /></button>
          </div>

          {expanded === ev.id && (
            <div className="px-3 pb-3 space-y-3 border-t border-border pt-3">
              <div className="flex flex-wrap gap-1.5">
                <IconBtn icon={Pencil} label="Edit" onClick={() => setEditing(ev)} />
                <IconBtn icon={Copy} label="Duplicate" onClick={() => duplicate(ev)} />
                {ev.publication_status === 'published'
                  ? <IconBtn icon={EyeOff} label="Unpublish" onClick={() => setStatus(ev, 'draft')} disabled={busy[ev.id]} />
                  : <IconBtn icon={Eye} label="Publish" onClick={() => setStatus(ev, 'published')} disabled={busy[ev.id] || !canPublish} />}
                {ev.publication_status !== 'cancelled' && <IconBtn icon={Ban} label="Cancel" onClick={() => setStatus(ev, 'cancelled')} disabled={busy[ev.id]} />}
              </div>

              <div>
                <p className="text-[11px] font-semibold text-muted-foreground mb-1.5">Lineup</p>
                <div className="space-y-1.5">
                  {(lineups[ev.id] || []).length ? (lineups[ev.id]).map(la => (
                    <div key={la.id} className="flex items-center justify-between p-2 rounded-lg bg-secondary/60">
                      <span className="text-xs font-medium truncate">{la.artist_name}</span>
                      {la.status === 'confirmed' ? <span className="text-[10px] text-emerald-400 flex items-center gap-0.5"><Check className="w-3 h-3" />Confirmed</span>
                        : la.status === 'declined' ? <span className="text-[10px] text-destructive flex items-center gap-0.5"><X className="w-3 h-3" />Declined</span>
                        : <StatusPill status="pending" />}
                    </div>
                  )) : <p className="text-[11px] text-muted-foreground">No artists linked yet.</p>}
                </div>
              </div>

              <div>
                <p className="text-[11px] font-semibold text-muted-foreground mb-1.5 flex items-center gap-1"><Music2 className="w-3 h-3" />Send association request</p>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search DJs/artists…" className="w-full pl-9 pr-3 py-2 rounded-xl bg-secondary/60 border border-border text-xs focus:outline-none focus:ring-2 focus:ring-primary" />
                </div>
                <div className="mt-1.5 space-y-1.5 max-h-40 overflow-y-auto">
                  {filteredArtists.slice(0, 6).map(a => {
                    const linked = (lineups[ev.id] || []).some(l => l.artist_id === a.id);
                    return (
                      <div key={a.id} className="flex items-center gap-2 p-2 rounded-lg bg-secondary/60">
                        <div className="w-7 h-7 rounded-full overflow-hidden bg-secondary shrink-0">{a.photo_url && <Image src={a.photo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
                        <div className="flex-1 min-w-0"><p className="text-xs font-medium truncate">{a.stage_name}</p><p className="text-[9px] text-muted-foreground truncate">{a.genres?.join(', ')}</p></div>
                        <button onClick={() => sendRequest(ev, a)} disabled={linked || busy[`req-${ev.id}`]} className="text-[10px] px-2.5 py-1 rounded-full bg-primary text-primary-foreground font-semibold disabled:opacity-50">{linked ? 'Sent' : 'Request'}</button>
                      </div>
                    );
                  })}
                </div>
                <p className="text-[10px] text-muted-foreground mt-1.5">Artists are added as <strong>pending</strong>. They must confirm before "DJ/Artist Confirmed" shows publicly.</p>
              </div>
            </div>
          )}
        </div>
      )) : <EmptyState title="No events yet" subtitle="Create your first event." icon={Plus} />}

      {creating && <EventEditor venue={venue} event={null} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load(); }} />}
      {editing && <EventEditor venue={venue} event={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function IconBtn({ icon: Icon, label, onClick, disabled }) {
  return <button onClick={onClick} disabled={disabled} className="flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-secondary/60 border border-border text-[11px] font-semibold disabled:opacity-50"><Icon className="w-3 h-3" />{label}</button>;
}
