import { useEffect, useState } from 'react';
import { listCommunityEvents, updateCommunityEvent } from '@/services/events';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { Users, Flag, Trash2, RotateCcw, Loader2 } from 'lucide-react';

export default function AdminCommunity() {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState({});

  const load = async () => {
    setLoading(true);
    try {
      const e = await listCommunityEvents({ sort: '-created_date', limit: 200 });
      setEvents(e);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const setStatus = async (ev, status) => {
    setBusy(b => ({ ...b, [ev.id]: true }));
    try { await updateCommunityEvent(ev.id, { status }); await load(); }
    finally { setBusy(b => ({ ...b, [ev.id]: false })); }
  };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-muted-foreground">Moderate community events. Remove anything that violates platform rules or applicable law.</p>
      {events.length ? events.map(ev => (
        <div key={ev.id} className="p-3 rounded-2xl bg-card border border-border">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-magenta/20 text-magenta">{ev.privacy === 'private' ? 'Private' : 'Community'}</span>
            <StatusPill status={ev.status === 'active' ? 'approved' : ev.status === 'flagged' ? 'more_info' : 'rejected'} />
          </div>
          <p className="text-sm font-semibold mt-1.5">{ev.title}</p>
          <p className="text-[10px] text-muted-foreground">{ev.creator_name} · {new Date(ev.start_time).toLocaleString()}</p>
          <div className="flex gap-1.5 mt-2">
            {ev.status !== 'flagged' && <button onClick={() => setStatus(ev, 'flagged')} disabled={busy[ev.id]} className="flex-1 py-2 rounded-lg bg-gold/15 text-gold text-xs font-semibold flex items-center justify-center gap-1"><Flag className="w-3 h-3" />Flag</button>}
            {ev.status !== 'removed' && <button onClick={() => setStatus(ev, 'removed')} disabled={busy[ev.id]} className="flex-1 py-2 rounded-lg bg-destructive/15 text-destructive text-xs font-semibold flex items-center justify-center gap-1"><Trash2 className="w-3 h-3" />Remove</button>}
            {ev.status !== 'active' && <button onClick={() => setStatus(ev, 'active')} disabled={busy[ev.id]} className="flex-1 py-2 rounded-lg bg-emerald-400/15 text-emerald-400 text-xs font-semibold flex items-center justify-center gap-1"><RotateCcw className="w-3 h-3" />Restore</button>}
          </div>
        </div>
      )) : <EmptyState title="No community events" icon={Users} />}
    </div>
  );
}
