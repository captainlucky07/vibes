import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  listPromoterProfiles, createPromoterProfile, updatePromoterProfile, listArtists,
} from '@/services/artists';
import { listEvents, createEvent as createEventRecord, createEventArtist } from '@/services/events';
import { listVenues } from '@/services/venues';
import { uploadFile } from '@/services/storage';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import StatusPill from '@/components/StatusPill';
import VerificationBadge from '@/components/VerificationBadge';
import EmptyState from '@/components/EmptyState';
import { Megaphone, ArrowLeft, Save, Loader2, Camera, Plus, X, Calendar, Link2 } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";

export default function PromoterDashboard() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  const [profile, setProfile] = useState(null);
  const [events, setEvents] = useState([]);
  const [artists, setArtists] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ organization_name: '', bio: '', city: '', photo_url: '', contact_email: '', contact_phone: '' });
  const [evForm, setEvForm] = useState({ title: '', start_time: '', venue_id: '', music_genre: '', description: '' });
  const [venues, setVenues] = useState([]);
  const [linkEventId, setLinkEventId] = useState('');
  const [linkArtistId, setLinkArtistId] = useState('');

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [p, e, v, a] = await Promise.all([
        listPromoterProfiles({ where: { user_id: user.id }, sort: '-created_date', limit: 5 }),
        listEvents({ where: { promoter_id: user.id }, sort: '-start_time', limit: 50 }),
        listVenues({ sort: '-created_date', limit: 100 }),
        listArtists({ sort: '-created_date', limit: 100 }),
      ]);
      if (p[0]) { setProfile(p[0]); setForm({ organization_name: p[0].organization_name || '', bio: p[0].bio || '', city: p[0].city || '', photo_url: p[0].photo_url || '', contact_email: p[0].contact_email || '', contact_phone: p[0].contact_phone || '' }); }
      setEvents(e); setVenues(v); setArtists(a);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [user?.id]);

  if (!user) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;
  if (user.role !== 'promoter' && user.role !== 'admin' && user.primary_role !== 'promoter' && !(user.roles || []).includes('promoter')) return <div className="p-6"><EmptyState title="Promoter access required" icon={Megaphone} /></div>;

  const set = (k, v) => setForm(s => ({ ...s, [k]: v }));
  const onPhoto = async (e) => { const f = e.target.files?.[0]; if (!f) return; const { file_url } = await uploadFile(f); set('photo_url', file_url); };

  const save = async () => {
    setSaving(true);
    try {
      const payload = { ...form, user_id: user.id, user_name: user.display_name || user.email };
      if (profile) await updatePromoterProfile(profile.id, payload);
      else await createPromoterProfile({ ...payload, verified: false, verification_status: 'none' });
      setEditing(false); await load();
    } finally { setSaving(false); }
  };

  const createEvent = async () => {
    if (!evForm.title || !evForm.start_time) return;
    const venue = venues.find(v => v.id === evForm.venue_id);
    await createEventRecord({
      title: evForm.title, venue_id: evForm.venue_id || undefined, venue_name: venue?.name,
      promoter_id: user.id, start_time: new Date(evForm.start_time).toISOString(),
      music_genre: evForm.music_genre, description: evForm.description, status: 'scheduled',
    });
    setCreating(false); setEvForm({ title: '', start_time: '', venue_id: '', music_genre: '', description: '' });
    load();
  };

  const linkArtist = async () => {
    if (!linkEventId || !linkArtistId) return;
    const a = artists.find(x => x.id === linkArtistId);
    // always created as pending — the artist must confirm. Prevents false claims.
    await createEventArtist({ event_id: linkEventId, artist_id: linkArtistId, artist_name: a?.stage_name, status: 'pending', role: 'performer', requested_at: new Date().toISOString() });
    setLinkEventId(''); setLinkArtistId('');
  };

  if (loading) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;

  return (
    <div className="pb-10 px-4 pt-4 animate-fade-in">
      <div className="flex items-center gap-3 mb-5">
        <button onClick={() => nav('/profile')} className="p-2 rounded-full bg-secondary/60"><ArrowLeft className="w-4 h-4" /></button>
        <h1 className="font-display font-extrabold text-xl">Promoter Dashboard</h1>
      </div>

      {!profile || editing ? (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-16 h-16 rounded-2xl overflow-hidden bg-secondary border border-border relative">
              {form.photo_url ? <Image src={form.photo_url} alt="" className="w-full h-full" fittingType="fill" /> : <Megaphone className="w-full h-full p-4 text-muted-foreground" />}
              <label className="absolute bottom-1 right-1 p-1.5 rounded-full bg-primary text-primary-foreground cursor-pointer"><Camera className="w-3 h-3" /><input type="file" accept="image/*" className="hidden" onChange={onPhoto} /></label>
            </div>
            <F l="Organization name"><input className={input} value={form.organization_name} onChange={e => set('organization_name', e.target.value)} /></F>
          </div>
          <F l="City"><input className={input} value={form.city} onChange={e => set('city', e.target.value)} /></F>
          <F l="Bio"><textarea rows={2} className={input} value={form.bio} onChange={e => set('bio', e.target.value)} /></F>
          <div className="grid grid-cols-2 gap-3">
            <F l="Email"><input className={input} value={form.contact_email} onChange={e => set('contact_email', e.target.value)} /></F>
            <F l="Phone"><input className={input} value={form.contact_phone} onChange={e => set('contact_phone', e.target.value)} /></F>
          </div>
          <button onClick={save} disabled={saving || !form.organization_name} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 disabled:opacity-50">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}{profile ? 'Save' : 'Create profile'}
          </button>
        </div>
      ) : (
        <>
          <div className="p-4 rounded-2xl bg-card border border-border">
            <div className="flex items-center gap-3">
              <div className="w-14 h-14 rounded-2xl overflow-hidden bg-secondary">{profile.photo_url && <Image src={profile.photo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5"><h2 className="font-display font-bold truncate">{profile.organization_name}</h2>{profile.verified && <VerificationBadge type="promoter" />}</div>
                <p className="text-[11px] text-muted-foreground">{profile.city}</p>
              </div>
            </div>
            <div className="flex items-center justify-between mt-3"><span className="text-xs text-muted-foreground">Verification</span><StatusPill status={profile.verification_status} /></div>
            <button onClick={() => setEditing(true)} className="w-full mt-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm font-semibold">Edit profile</button>
            <button onClick={() => nav('/verification')} className="w-full mt-2 py-2.5 rounded-xl bg-primary/15 border border-primary/30 text-primary text-sm font-semibold">Verification center</button>
          </div>

          <div className="flex items-center justify-between mt-5 mb-2">
            <h2 className="font-display font-bold text-sm flex items-center gap-1.5"><Calendar className="w-4 h-4" />Your events</h2>
            <button onClick={() => setCreating(true)} className="text-xs flex items-center gap-1 text-primary font-semibold"><Plus className="w-3.5 h-3.5" />New</button>
          </div>
          <div className="space-y-2">
            {events.length ? events.map(e => (
              <div key={e.id} className="p-3 rounded-xl bg-card border border-border">
                <p className="text-sm font-semibold">{e.title}</p>
                <p className="text-[10px] text-muted-foreground">{new Date(e.start_time).toLocaleString()} · {e.venue_name || 'No venue'}</p>
              </div>
            )) : <EmptyState title="No events yet" subtitle="Create your first event draft." />}
          </div>

          <h2 className="font-display font-bold text-sm mt-5 mb-2 flex items-center gap-1.5"><Link2 className="w-4 h-4" />Link an artist</h2>
          <div className="p-3 rounded-xl bg-card border border-border space-y-2">
            <p className="text-[10px] text-muted-foreground">Artists are always added as <strong>pending</strong> — they must confirm. You can't claim someone is performing without their approval.</p>
            <select className={input} value={linkEventId} onChange={e => setLinkEventId(e.target.value)}>
              <option value="">Select event…</option>
              {events.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
            <select className={input} value={linkArtistId} onChange={e => setLinkArtistId(e.target.value)}>
              <option value="">Select artist…</option>
              {artists.map(a => <option key={a.id} value={a.id}>{a.stage_name}</option>)}
            </select>
            <button onClick={linkArtist} disabled={!linkEventId || !linkArtistId} className="w-full py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-50">Send request</button>
          </div>
        </>
      )}

      {creating && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end" onClick={() => setCreating(false)}>
          <div className="w-full bg-card border-t border-border rounded-t-3xl p-5 animate-slide-up max-w-2xl mx-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4"><h2 className="font-display font-bold text-lg">Create event draft</h2><button onClick={() => setCreating(false)} className="p-1.5 rounded-full bg-secondary"><X className="w-4 h-4" /></button></div>
            <div className="space-y-3">
              <input className={input} placeholder="Event title" value={evForm.title} onChange={e => setEvForm({ ...evForm, title: e.target.value })} />
              <input type="datetime-local" className={input} value={evForm.start_time} onChange={e => setEvForm({ ...evForm, start_time: e.target.value })} />
              <select className={input} value={evForm.venue_id} onChange={e => setEvForm({ ...evForm, venue_id: e.target.value })}>
                <option value="">Select venue (optional)…</option>
                {venues.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
              <input className={input} placeholder="Music genre" value={evForm.music_genre} onChange={e => setEvForm({ ...evForm, music_genre: e.target.value })} />
              <textarea rows={3} className={input} placeholder="Description" value={evForm.description} onChange={e => setEvForm({ ...evForm, description: e.target.value })} />
              <button onClick={createEvent} disabled={!evForm.title || !evForm.start_time} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold disabled:opacity-50">Create event</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function F({ l, children }) { return <div className="space-y-1.5"><label className="text-xs font-semibold text-muted-foreground">{l}</label>{children}</div>; }
