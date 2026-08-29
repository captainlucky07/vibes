import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listStaffProfiles, createStaffProfile, updateStaffProfile } from '@/services/artists';
import { listVenues } from '@/services/venues';
import { uploadFile } from '@/services/storage';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import StatusPill from '@/components/StatusPill';
import VerificationBadge from '@/components/VerificationBadge';
import EmptyState from '@/components/EmptyState';
import { STAFF_SPECIALTIES } from '@/lib/roles';
import { Users, ArrowLeft, Save, Loader2, Camera, Check, Store } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";

export default function StaffDashboard() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  const [profile, setProfile] = useState(null);
  const [venues, setVenues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [form, setForm] = useState({ full_name: '', bio: '', experience_years: 0, specialties: [], city: '', photo_url: '' });
  const [venueId, setVenueId] = useState('');

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [p, v] = await Promise.all([
        listStaffProfiles({ where: { user_id: user.id }, sort: '-created_date', limit: 5 }),
        listVenues({ sort: '-created_date', limit: 200 }),
      ]);
      if (p[0]) { setProfile(p[0]); setForm({ full_name: p[0].full_name || '', bio: p[0].bio || '', experience_years: p[0].experience_years || 0, specialties: p[0].specialties || [], city: p[0].city || '', photo_url: p[0].photo_url || '' }); }
      setVenues(v);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [user?.id]);

  if (!user) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;
  if (user.role !== 'staff' && user.role !== 'admin' && user.primary_role !== 'staff' && !(user.roles || []).includes('staff')) return <div className="p-6"><EmptyState title="Staff access required" icon={Users} /></div>;

  const set = (k, v) => setForm(s => ({ ...s, [k]: v }));
  const toggleSpec = s => set('specialties', form.specialties.includes(s) ? form.specialties.filter(x => x !== s) : [...form.specialties, s]);
  const onPhoto = async (e) => { const f = e.target.files?.[0]; if (!f) return; const { file_url } = await uploadFile(f); set('photo_url', file_url); };

  const save = async () => {
    setSaving(true);
    try {
      const payload = { ...form, user_id: user.id, user_name: user.display_name || user.email };
      if (profile) await updateStaffProfile(profile.id, payload);
      else await createStaffProfile({ ...payload, verified: false, verification_status: 'none', association_status: 'none' });
      setEditing(false); await load();
    } finally { setSaving(false); }
  };

  const requestVenue = async () => {
    if (!venueId) return;
    setRequesting(true);
    try {
      const venue = venues.find(v => v.id === venueId);
      await updateStaffProfile(profile.id, { venue_id: venueId, venue_name: venue?.name, association_status: 'pending' });
      await load(); setVenueId('');
    } finally { setRequesting(false); }
  };

  if (loading) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;

  return (
    <div className="pb-10 px-4 pt-4 animate-fade-in">
      <div className="flex items-center gap-3 mb-5">
        <button onClick={() => nav('/profile')} className="p-2 rounded-full bg-secondary/60"><ArrowLeft className="w-4 h-4" /></button>
        <h1 className="font-display font-extrabold text-xl">Staff Dashboard</h1>
      </div>

      {!profile || editing ? (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-16 h-16 rounded-2xl overflow-hidden bg-secondary border border-border relative">
              {form.photo_url ? <Image src={form.photo_url} alt="" className="w-full h-full" fittingType="fill" /> : <Users className="w-full h-full p-4 text-muted-foreground" />}
              <label className="absolute bottom-1 right-1 p-1.5 rounded-full bg-primary text-primary-foreground cursor-pointer"><Camera className="w-3 h-3" /><input type="file" accept="image/*" className="hidden" onChange={onPhoto} /></label>
            </div>
            <F l="Full name"><input className={input} value={form.full_name} onChange={e => set('full_name', e.target.value)} /></F>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <F l="City"><input className={input} value={form.city} onChange={e => set('city', e.target.value)} /></F>
            <F l="Experience (years)"><input type="number" min="0" className={input} value={form.experience_years} onChange={e => set('experience_years', Number(e.target.value))} /></F>
          </div>
          <F l="Bio"><textarea rows={2} className={input} value={form.bio} onChange={e => set('bio', e.target.value)} placeholder="Your service experience" /></F>
          <F l="Service specialties">
            <div className="flex flex-wrap gap-2">{STAFF_SPECIALTIES.map(s => { const on = form.specialties.includes(s); return <button key={s} onClick={() => toggleSpec(s)} className={`text-xs px-3 py-1.5 rounded-full border flex items-center gap-1 ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border'}`}>{on && <Check className="w-3 h-3" />}{s}</button>; })}</div>
          </F>
          <button onClick={save} disabled={saving || !form.full_name} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 disabled:opacity-50">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}{profile ? 'Save' : 'Create profile'}
          </button>
        </div>
      ) : (
        <>
          <div className="p-4 rounded-2xl bg-card border border-border">
            <div className="flex items-center gap-3">
              <div className="w-14 h-14 rounded-2xl overflow-hidden bg-secondary">{profile.photo_url && <Image src={profile.photo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5"><h2 className="font-display font-bold truncate">{profile.full_name}</h2>{profile.verified && <VerificationBadge type="staff" />}</div>
                <p className="text-[11px] text-muted-foreground">{profile.city} · {profile.specialties?.join(', ')}</p>
              </div>
            </div>
            <button onClick={() => setEditing(true)} className="w-full mt-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm font-semibold">Edit profile</button>
          </div>

          <div className="p-4 rounded-2xl bg-card border border-border mt-3">
            <h2 className="font-display font-bold text-sm flex items-center gap-1.5 mb-2"><Store className="w-4 h-4" />Venue association</h2>
            {profile.venue_name ? (
              <div>
                <div className="flex items-center justify-between">
                  <div><p className="text-sm font-semibold">{profile.venue_name}</p><p className="text-[10px] text-muted-foreground">Association</p></div>
                  <StatusPill status={profile.association_status === 'approved' ? 'verified' : profile.association_status === 'rejected' ? 'rejected' : 'pending'} />
                </div>
                {profile.association_status === 'approved' && <p className="text-[11px] text-emerald-400 mt-2">You're approved at this venue.</p>}
                {profile.association_status === 'pending' && <p className="text-[11px] text-muted-foreground mt-2">Waiting for the venue to approve your request.</p>}
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-[11px] text-muted-foreground">Request to work at a venue. The venue must approve.</p>
                <select className={input} value={venueId} onChange={e => setVenueId(e.target.value)}>
                  <option value="">Select venue…</option>
                  {venues.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
                <button onClick={requestVenue} disabled={!venueId || requesting} className="w-full py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-50">{requesting ? 'Sending…' : 'Request association'}</button>
              </div>
            )}
            <button onClick={() => nav('/verification')} className="w-full mt-3 py-2.5 rounded-xl bg-primary/15 border border-primary/30 text-primary text-sm font-semibold">Verification center</button>
          </div>
        </>
      )}
    </div>
  );
}

function F({ l, children }) { return <div className="space-y-1.5"><label className="text-xs font-semibold text-muted-foreground">{l}</label>{children}</div>; }
