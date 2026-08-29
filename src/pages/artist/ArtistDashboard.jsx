import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { base44 } from '@/api/base44Client';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import StatusPill from '@/components/StatusPill';
import VerificationBadge from '@/components/VerificationBadge';
import EmptyState from '@/components/EmptyState';
import { CUSTOMER_GENRES } from '@/lib/roles';
import { Music2, ArrowLeft, Save, Loader2, Camera, Check, Calendar } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";

export default function ArtistDashboard() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  const [artist, setArtist] = useState(null);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyB, setBusyB] = useState({});
  const [form, setForm] = useState({ stage_name: '', bio: '', city: '', genres: [], photo_url: '', sample_links: '' });

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const a = await base44.entities.Artist.filter({ user_id: user.id }, '-created_date', 5);
      if (a[0]) {
        setArtist(a[0]);
        setForm({ stage_name: a[0].stage_name || '', bio: a[0].bio || '', city: a[0].city || '', genres: a[0].genres || [], photo_url: a[0].photo_url || '', sample_links: (a[0].sample_links || []).join(', ') });
        const ea = await base44.entities.EventArtist.filter({ artist_id: a[0].id }, '-created_date', 30);
        setEvents(ea);
      }
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [user?.id]);

  if (!user) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;
  if (user.role !== 'dj' && user.role !== 'admin' && user.primary_role !== 'dj' && !(user.roles || []).includes('dj')) return <div className="p-6"><EmptyState title="DJ access required" icon={Music2} /></div>;

  const set = (k, v) => setForm(s => ({ ...s, [k]: v }));
  const toggleGenre = g => set('genres', form.genres.includes(g) ? form.genres.filter(x => x !== g) : [...form.genres, g]);
  const onPhoto = async (e) => { const f = e.target.files?.[0]; if (!f) return; const { file_url } = await base44.integrations.Core.UploadFile({ file: f }); set('photo_url', file_url); };

  const save = async () => {
    setSaving(true);
    try {
      const payload = { ...form, sample_links: form.sample_links.split(',').map(s => s.trim()).filter(Boolean), user_id: user.id };
      if (artist) await base44.entities.Artist.update(artist.id, payload);
      else await base44.entities.Artist.create({ ...payload, verified: false, verification_status: 'none', follower_count: 0 });
      setEditing(false); await load();
    } finally { setSaving(false); }
  };
  const respondBooking = async (ea, action) => {
    setBusyB(b => ({ ...b, [ea.id]: true }));
    try {
      const res = await base44.functions.invoke('respondEventArtist', { event_artist_id: ea.id, action });
      if (res?.data?.error) throw new Error(res.data.error);
      await load();
    } finally { setBusyB(b => ({ ...b, [ea.id]: false })); }
  };

  if (loading) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;

  return (
    <div className="pb-10 px-4 pt-4 animate-fade-in">
      <div className="flex items-center gap-3 mb-5">
        <button onClick={() => nav('/profile')} className="p-2 rounded-full bg-secondary/60"><ArrowLeft className="w-4 h-4" /></button>
        <h1 className="font-display font-extrabold text-xl">Artist Dashboard</h1>
      </div>

      {!artist || editing ? (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-16 h-16 rounded-2xl overflow-hidden bg-secondary border border-border relative">
              {form.photo_url ? <Image src={form.photo_url} alt="" className="w-full h-full" fittingType="fill" /> : <Music2 className="w-full h-full p-4 text-muted-foreground" />}
              <label className="absolute bottom-1 right-1 p-1.5 rounded-full bg-primary text-primary-foreground cursor-pointer"><Camera className="w-3 h-3" /><input type="file" accept="image/*" className="hidden" onChange={onPhoto} /></label>
            </div>
            <F l="Stage name"><input className={input} value={form.stage_name} onChange={e => set('stage_name', e.target.value)} placeholder="DJ name" /></F>
          </div>
          <F l="City"><input className={input} value={form.city} onChange={e => set('city', e.target.value)} /></F>
          <F l="Bio"><textarea rows={3} className={input} value={form.bio} onChange={e => set('bio', e.target.value)} /></F>
          <F l="Genres">
            <div className="flex flex-wrap gap-2">{CUSTOMER_GENRES.map(g => { const on = form.genres.includes(g); return <button key={g} onClick={() => toggleGenre(g)} className={`text-xs px-3 py-1.5 rounded-full border flex items-center gap-1 ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border'}`}>{on && <Check className="w-3 h-3" />}{g}</button>; })}</div>
          </F>
          <F l="Sample links (comma separated)"><input className={input} value={form.sample_links} onChange={e => set('sample_links', e.target.value)} placeholder="SoundCloud, Mixcloud" /></F>
          <button onClick={save} disabled={saving || !form.stage_name} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 disabled:opacity-50">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}{artist ? 'Save changes' : 'Create profile'}
          </button>
        </div>
      ) : (
        <>
          <div className="p-4 rounded-2xl bg-card border border-border">
            <div className="flex items-center gap-3">
              <div className="w-14 h-14 rounded-2xl overflow-hidden bg-secondary">{artist.photo_url && <Image src={artist.photo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5"><h2 className="font-display font-bold truncate">{artist.stage_name}</h2>{artist.verified && <VerificationBadge type="artist" />}</div>
                <p className="text-[11px] text-muted-foreground">{artist.city} · {artist.genres?.join(', ')}</p>
              </div>
            </div>
            <div className="flex items-center justify-between mt-3">
              <span className="text-xs text-muted-foreground">Verification</span>
              <StatusPill status={artist.verification_status} />
            </div>
            {artist.admin_feedback && <p className="text-[11px] text-muted-foreground mt-2 p-2 rounded-lg bg-secondary/60">{artist.admin_feedback}</p>}
            <button onClick={() => setEditing(true)} className="w-full mt-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm font-semibold">Edit profile</button>
            <button onClick={() => nav('/verification')} className="w-full mt-2 py-2.5 rounded-xl bg-primary/15 border border-primary/30 text-primary text-sm font-semibold">Verification center</button>
          </div>

          <h2 className="font-display font-bold text-sm mt-5 mb-2 flex items-center gap-1.5"><Calendar className="w-4 h-4" />Your bookings</h2>
          <div className="space-y-2">
            {events.length ? events.map(ea => (
              <div key={ea.id} className="p-3 rounded-xl bg-card border border-border">
                <div className="flex items-center justify-between">
                  <div><p className="text-sm font-semibold">{ea.artist_name}</p><p className="text-[10px] text-muted-foreground">{ea.role || 'performer'}</p></div>
                  <StatusPill status={ea.status === 'confirmed' ? 'approved' : ea.status === 'declined' ? 'rejected' : 'pending'} />
                </div>
                {ea.status === 'pending' && (
                  <div className="flex gap-2 mt-2">
                    <button onClick={() => respondBooking(ea, 'confirm')} disabled={busyB[ea.id]} className="flex-1 py-1.5 rounded-full bg-emerald-400/15 text-emerald-400 text-xs font-semibold disabled:opacity-50">Confirm</button>
                    <button onClick={() => respondBooking(ea, 'decline')} disabled={busyB[ea.id]} className="flex-1 py-1.5 rounded-full bg-destructive/15 text-destructive text-xs font-semibold disabled:opacity-50">Decline</button>
                  </div>
                )}
              </div>
            )) : <EmptyState title="No bookings yet" subtitle="Promoters will request you for events." />}
          </div>
        </>
      )}
    </div>
  );
}

function F({ l, children }) { return <div className="space-y-1.5"><label className="text-xs font-semibold text-muted-foreground">{l}</label>{children}</div>; }
