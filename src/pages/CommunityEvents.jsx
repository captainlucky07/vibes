import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listCommunityEvents, createCommunityEvent } from '@/services/events';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import EmptyState from '@/components/EmptyState';
import { Users, Plus, X, Calendar, MapPin, ShieldCheck, Info } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";
const TYPES = [
  { value: 'house_party', label: 'House party' },
  { value: 'birthday', label: 'Birthday party' },
  { value: 'private_gathering', label: 'Private gathering' },
  { value: 'community', label: 'Community event' },
  { value: 'other', label: 'Other' },
];

export default function CommunityEvents() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ title: '', event_type: 'house_party', start_time: '', location_text: '', description: '', capacity: '', contact_info: '', rules: '', privacy: 'community' });

  const load = async () => {
    setLoading(true);
    try {
      const e = await listCommunityEvents({ sort: '-start_time', limit: 100 });
      setEvents(e);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const set = (k, v) => setForm(s => ({ ...s, [k]: v }));
  const create = async () => {
    if (!form.title || !form.start_time) return;
    setSaving(true);
    try {
      await createCommunityEvent({
        creator_id: user.id, creator_name: user.display_name || user.email,
        title: form.title, event_type: form.event_type, start_time: new Date(form.start_time).toISOString(),
        location_text: form.location_text, description: form.description, capacity: form.capacity ? Number(form.capacity) : undefined,
        contact_info: form.contact_info, rules: form.rules, privacy: form.privacy, status: 'active',
      });
      setCreating(false); setForm({ title: '', event_type: 'house_party', start_time: '', location_text: '', description: '', capacity: '', contact_info: '', rules: '', privacy: 'community' });
      load();
    } finally { setSaving(false); }
  };

  return (
    <div className="pb-10 px-4 pt-4 animate-fade-in">
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <button onClick={() => nav('/profile')} className="p-2 rounded-full bg-secondary/60"><Users className="w-4 h-4" /></button>
          <h1 className="font-display font-extrabold text-xl">Community Events</h1>
        </div>
        <button onClick={() => setCreating(true)} className="text-xs flex items-center gap-1 text-primary font-semibold"><Plus className="w-3.5 h-3.5" />Host</button>
      </div>

      <div className="p-3 rounded-xl bg-primary/10 border border-primary/30 flex items-start gap-2 mb-4">
        <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
        <p className="text-[11px] text-muted-foreground">Community events are created by users, not verified businesses. They are clearly labeled. Organizers are responsible for complying with applicable laws, permits, venue rules and safety requirements.</p>
      </div>

      {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : (
        <div className="space-y-2">
          {events.length ? events.map(e => (
            <div key={e.id} className="p-3 rounded-2xl bg-card border border-border">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-magenta/20 text-magenta">{e.privacy === 'private' ? 'Private Event' : 'Community Event'}</span>
                <span className="text-[10px] text-muted-foreground capitalize">{e.event_type.replace('_', ' ')}</span>
              </div>
              <h3 className="font-display font-bold text-sm mt-2">{e.title}</h3>
              <p className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5"><Calendar className="w-3 h-3" />{new Date(e.start_time).toLocaleString()}</p>
              {e.location_text && <p className="text-[11px] text-muted-foreground flex items-center gap-1"><MapPin className="w-3 h-3" />{e.location_text}</p>}
              {e.description && <p className="text-xs text-muted-foreground mt-1.5 line-clamp-2">{e.description}</p>}
              <p className="text-[10px] text-muted-foreground mt-2">Hosted by {e.creator_name}</p>
            </div>
          )) : <EmptyState title="No community events yet" subtitle="Host a house party, birthday or gathering." icon={Users} />}
        </div>
      )}

      {creating && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end" onClick={() => setCreating(false)}>
          <div className="w-full bg-card border-t border-border rounded-t-3xl p-5 animate-slide-up max-w-2xl mx-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4"><h2 className="font-display font-bold text-lg">Host an event</h2><button onClick={() => setCreating(false)} className="p-1.5 rounded-full bg-secondary"><X className="w-4 h-4" /></button></div>
            <div className="space-y-3">
              <input className={input} placeholder="Event name" value={form.title} onChange={e => set('title', e.target.value)} />
              <div className="grid grid-cols-2 gap-3">
                <select className={input} value={form.event_type} onChange={e => set('event_type', e.target.value)}>{TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select>
                <select className={input} value={form.privacy} onChange={e => set('privacy', e.target.value)}>
                  <option value="community">Community (public)</option>
                  <option value="private">Private</option>
                </select>
              </div>
              <input type="datetime-local" className={input} value={form.start_time} onChange={e => set('start_time', e.target.value)} />
              <input className={input} placeholder="General location" value={form.location_text} onChange={e => set('location_text', e.target.value)} />
              <textarea rows={3} className={input} placeholder="Description" value={form.description} onChange={e => set('description', e.target.value)} />
              <div className="grid grid-cols-2 gap-3">
                <input type="number" className={input} placeholder="Capacity" value={form.capacity} onChange={e => set('capacity', e.target.value)} />
                <input className={input} placeholder="Contact info" value={form.contact_info} onChange={e => set('contact_info', e.target.value)} />
              </div>
              <textarea rows={2} className={input} placeholder="Rules / restrictions" value={form.rules} onChange={e => set('rules', e.target.value)} />
              <div className="p-2.5 rounded-xl bg-secondary/60 flex items-start gap-2"><ShieldCheck className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" /><p className="text-[10px] text-muted-foreground">You are responsible for complying with applicable laws, permits and safety requirements.</p></div>
              <button onClick={create} disabled={!form.title || !form.start_time || saving} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold disabled:opacity-50">{saving ? 'Creating…' : 'Post event'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
