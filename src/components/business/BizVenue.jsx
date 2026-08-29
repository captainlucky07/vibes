import { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import { useToast } from '@/components/ui/use-toast';
import { GENRES } from '@/lib/nightlife';
import { BUSINESS_TYPES } from '@/lib/roles';
import { Save, Loader2, UploadCloud, Plus } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";

export default function BizVenue({ venue, onSaved }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const [form, setForm] = useState({
    name: venue.name || '', type: venue.type || 'club', description: venue.description || '',
    address: venue.address || '', city: venue.city || '', lat: venue.lat || '', lng: venue.lng || '',
    phone: venue.phone || '', email: venue.email || '', logo_url: venue.logo_url || '', cover_url: venue.cover_url || '',
    photos: venue.photos || [], videos: venue.videos || [], music_genres: venue.music_genres || [],
    social_links: venue.social_links || { instagram: '', facebook: '', tiktok: '', website: '' },
    hours: venue.hours || { mon: '', tue: '', wed: '', thu: '', fri: '', sat: '', sun: '' },
  });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }));
  const setSocial = (k, v) => set('social_links', { ...form.social_links, [k]: v });
  const setHours = (k, v) => set('hours', { ...form.hours, [k]: v });
  const toggleGenre = g => set('music_genres', form.music_genres.includes(g) ? form.music_genres.filter(x => x !== g) : [...form.music_genres, g]);

  const upload = async (e, key) => {
    const f = e.target.files?.[0]; if (!f) return;
    const { file_url } = await base44.integrations.Core.UploadFile({ file: f });
    set(key, file_url);
  };
  const uploadPhotos = async (e) => {
    const files = Array.from(e.target.files || []);
    for (const f of files) {
      const { file_url } = await base44.integrations.Core.UploadFile({ file: f });
      set('photos', [...form.photos, file_url]);
    }
  };
  const uploadVideos = async (e) => {
    const files = Array.from(e.target.files || []);
    for (const f of files) {
      const { file_url } = await base44.integrations.Core.UploadFile({ file: f });
      set('videos', [...form.videos, file_url]);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await base44.entities.Venue.update(venue.id, {
        ...form,
        lat: form.lat === '' ? undefined : Number(form.lat),
        lng: form.lng === '' ? undefined : Number(form.lng),
      });
      toast({ title: 'Venue updated', description: 'Your public profile is live.' });
      onSaved();
    } catch (e) {
      toast({ title: 'Could not save', description: e?.message || 'Try again.', variant: 'destructive' });
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-3">
      <div className="w-full h-32 rounded-2xl overflow-hidden bg-secondary border border-border relative">
        {form.cover_url ? <Image src={form.cover_url} alt="" className="w-full h-full" fittingType="fill" /> : <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">No cover</div>}
        <label className="absolute bottom-2 right-2 p-2 rounded-full bg-primary text-primary-foreground cursor-pointer"><UploadCloud className="w-4 h-4" /><input type="file" accept="image/*" className="hidden" onChange={e => upload(e, 'cover_url')} /></label>
      </div>
      <div className="flex items-center gap-3">
        <div className="w-16 h-16 rounded-2xl overflow-hidden bg-secondary border border-border relative">
          {form.logo_url ? <Image src={form.logo_url} alt="" className="w-full h-full" fittingType="fill" /> : <div className="w-full h-full" />}
          <label className="absolute bottom-1 right-1 p-1.5 rounded-full bg-primary text-primary-foreground cursor-pointer"><UploadCloud className="w-3 h-3" /><input type="file" accept="image/*" className="hidden" onChange={e => upload(e, 'logo_url')} /></label>
        </div>
        <F l="Venue name"><input className={input} value={form.name} onChange={e => set('name', e.target.value)} /></F>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <F l="Venue type"><select className={input} value={form.type} onChange={e => set('type', e.target.value)}>{BUSINESS_TYPES.filter(b => ['club','lounge','restaurant','bar'].includes(b.value)).map(b => <option key={b.value} value={b.value}>{b.label}</option>)}</select></F>
        <F l="City"><input className={input} value={form.city} onChange={e => set('city', e.target.value)} /></F>
      </div>
      <F l="Description"><textarea rows={3} className={input} value={form.description} onChange={e => set('description', e.target.value)} /></F>
      <F l="Physical address"><input className={input} value={form.address} onChange={e => set('address', e.target.value)} /></F>
      <div className="grid grid-cols-2 gap-3">
        <F l="Latitude"><input className={input} value={form.lat} onChange={e => set('lat', e.target.value)} placeholder="-25.7479" /></F>
        <F l="Longitude"><input className={input} value={form.lng} onChange={e => set('lng', e.target.value)} placeholder="28.2386" /></F>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <F l="Phone"><input className={input} value={form.phone} onChange={e => set('phone', e.target.value)} /></F>
        <F l="Email"><input className={input} value={form.email} onChange={e => set('email', e.target.value)} /></F>
      </div>
      <F l="Music genres">
        <div className="flex flex-wrap gap-2">{GENRES.map(g => { const on = form.music_genres.includes(g); return <button key={g} onClick={() => toggleGenre(g)} className={`text-xs px-3 py-1.5 rounded-full border ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border'}`}>{g}</button>; })}</div>
      </F>
      <F l="Opening hours">
        <div className="grid grid-cols-2 gap-2">{Object.keys(form.hours).map(d => <input key={d} className={input} placeholder={d.toUpperCase()} value={form.hours[d]} onChange={e => setHours(d, e.target.value)} />)}</div>
      </F>
      <F l="Social links">
        <div className="grid grid-cols-2 gap-2">
          <input className={input} placeholder="Instagram" value={form.social_links.instagram || ''} onChange={e => setSocial('instagram', e.target.value)} />
          <input className={input} placeholder="Facebook" value={form.social_links.facebook || ''} onChange={e => setSocial('facebook', e.target.value)} />
          <input className={input} placeholder="TikTok" value={form.social_links.tiktok || ''} onChange={e => setSocial('tiktok', e.target.value)} />
          <input className={input} placeholder="Website" value={form.social_links.website || ''} onChange={e => setSocial('website', e.target.value)} />
        </div>
      </F>
      <F l="Venue photos">
        <label className="block p-3 rounded-xl border-2 border-dashed border-border cursor-pointer text-xs text-muted-foreground flex items-center gap-2"><Plus className="w-4 h-4" />Add photos<input type="file" accept="image/*" multiple className="hidden" onChange={uploadPhotos} /></label>
        {form.photos.length > 0 && <div className="grid grid-cols-4 gap-1.5 mt-2">{form.photos.map((p, i) => <div key={i} className="aspect-square rounded-lg overflow-hidden bg-secondary"><Image src={p} alt="" className="w-full h-full" fittingType="fill" /></div>)}</div>}
      </F>
      <F l="Venue videos">
        <label className="block p-3 rounded-xl border-2 border-dashed border-border cursor-pointer text-xs text-muted-foreground flex items-center gap-2"><Plus className="w-4 h-4" />Add videos<input type="file" accept="video/*" multiple className="hidden" onChange={uploadVideos} /></label>
        {form.videos.length > 0 && <p className="text-[11px] text-emerald-400 mt-1">{form.videos.length} video(s)</p>}
      </F>
      <button onClick={save} disabled={saving || !form.name} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 disabled:opacity-50">
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Save venue profile
      </button>
    </div>
  );
}

function F({ l, children }) { return <div className="space-y-1.5"><label className="text-xs font-semibold text-muted-foreground">{l}</label>{children}</div>; }
