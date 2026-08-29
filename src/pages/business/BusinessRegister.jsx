import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { base44 } from '@/api/base44Client';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import DocUpload from '@/components/DocUpload';
import { BUSINESS_TYPES } from '@/lib/roles';
import { Building2, ArrowLeft, ArrowRight, Check, Loader2, UploadCloud, Info } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";
const STEPS = ['Business', 'Contact', 'Documents', 'Submit'];

export default function BusinessRegister() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  const [step, setStep] = useState(0);
  const [appId, setAppId] = useState(null);
  const [docs, setDocs] = useState([]);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    business_name: '', trading_name: '', business_type: 'club', registration_number: '',
    address: '', city: '', description: '', contact_email: '', contact_phone: '', website: '',
    social_links: { instagram: '', facebook: '', tiktok: '' },
    representative_name: '', logo_url: '', cover_url: '', photos: [], liquor_license: false, license_number: '',
  });

  if (!user) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }));

  const onLogo = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    const { file_url } = await base44.integrations.Core.UploadFile({ file: f });
    set('logo_url', file_url);
  };
  const onCover = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    const { file_url } = await base44.integrations.Core.UploadFile({ file: f });
    set('cover_url', file_url);
  };
  const onPhotos = async (e) => {
    const files = Array.from(e.target.files || []);
    for (const f of files) {
      const { file_url } = await base44.integrations.Core.UploadFile({ file: f });
      set('photos', [...form.photos, file_url]);
    }
  };
  const setSocial = (k, v) => set('social_links', { ...form.social_links, [k]: v });

  const saveDraft = async () => {
    setSaving(true);
    try {
      if (appId) {
        await base44.entities.BusinessApplication.update(appId, form);
      } else {
        const app = await base44.entities.BusinessApplication.create({
          owner_id: user.id, owner_name: user.display_name || user.email, owner_email: user.email,
          status: 'draft', ...form,
        });
        setAppId(app.id);
      }
      setStep(s => Math.min(s + 1, STEPS.length - 1));
    } finally { setSaving(false); }
  };

  const submit = async () => {
    setSaving(true);
    try {
      const now = new Date().toISOString();
      let id = appId;
      if (!id) {
        const app = await base44.entities.BusinessApplication.create({ owner_id: user.id, owner_name: user.display_name || user.email, owner_email: user.email, ...form, status: 'draft' });
        id = app.id; setAppId(id);
      }
      await base44.entities.BusinessApplication.update(id, { status: 'submitted', submitted_at: now, ...form });
      // create an unverified venue so the owner can start managing immediately
      const venue = await base44.entities.Venue.create({
        name: form.business_name, type: form.business_type, city: form.city, address: form.address,
        description: form.description, logo_url: form.logo_url, cover_url: form.cover_url, owner_id: user.id,
        verified: false, vibe_score: 0, follower_count: 0, subscription_tier: 'free', photos: form.photos,
      });
      await base44.entities.BusinessApplication.update(id, { venue_id: venue.id });
      // Full reload so the role guard re-evaluates with the new business application/venue.
      window.location.href = '/business';
    } finally { setSaving(false); }
  };

  return (
    <div className="pb-10 px-4 pt-4 animate-fade-in">
      <div className="flex items-center gap-3 mb-4">
        <button onClick={() => nav('/profile')} className="p-2 rounded-full bg-secondary/60"><ArrowLeft className="w-4 h-4" /></button>
        <h1 className="font-display font-extrabold text-xl">Register your business</h1>
      </div>

      <div className="flex gap-1.5 mb-5">
        {STEPS.map((s, i) => <div key={s} className={`flex-1 h-1.5 rounded-full ${i <= step ? 'bg-primary' : 'bg-secondary'}`} />)}
      </div>

      {step === 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-16 h-16 rounded-2xl overflow-hidden bg-secondary border border-border">
              {form.logo_url ? <Image src={form.logo_url} alt="" className="w-full h-full" fittingType="fill" /> : <Building2 className="w-full h-full p-4 text-muted-foreground" />}
            </div>
            <label className="flex-1 p-3 rounded-xl border-2 border-dashed border-border cursor-pointer text-xs text-muted-foreground flex items-center gap-2"><UploadCloud className="w-4 h-4" />Upload logo<input type="file" accept="image/*" className="hidden" onChange={onLogo} /></label>
          </div>
          <F l="Legal business name"><input className={input} value={form.business_name} onChange={e => set('business_name', e.target.value)} placeholder="Registered name" /></F>
          <F l="Trading name (optional)"><input className={input} value={form.trading_name} onChange={e => set('trading_name', e.target.value)} /></F>
          <div className="grid grid-cols-2 gap-3">
            <F l="Business type">
              <select className={input} value={form.business_type} onChange={e => set('business_type', e.target.value)}>
                {BUSINESS_TYPES.map(b => <option key={b.value} value={b.value}>{b.label}</option>)}
              </select>
            </F>
            <F l="Reg. number (optional)"><input className={input} value={form.registration_number} onChange={e => set('registration_number', e.target.value)} /></F>
          </div>
          <F l="Physical address"><input className={input} value={form.address} onChange={e => set('address', e.target.value)} /></F>
          <F l="City"><input className={input} value={form.city} onChange={e => set('city', e.target.value)} /></F>
          <F l="Business description"><textarea rows={3} className={input} value={form.description} onChange={e => set('description', e.target.value)} placeholder="Tell customers what makes your venue special" /></F>
          <F l="Cover photo (optional)">
            <div className="w-full h-28 rounded-xl overflow-hidden bg-secondary border border-border relative">
              {form.cover_url ? <Image src={form.cover_url} alt="" className="w-full h-full" fittingType="fill" /> : <div className="w-full h-full flex items-center justify-center text-[11px] text-muted-foreground">No cover selected</div>}
              <label className="absolute bottom-2 right-2 p-2 rounded-full bg-primary text-primary-foreground cursor-pointer"><UploadCloud className="w-4 h-4" /><input type="file" accept="image/*" className="hidden" onChange={onCover} /></label>
            </div>
          </F>
          <F l="Venue photos (optional)">
            <label className="block p-3 rounded-xl border-2 border-dashed border-border cursor-pointer text-xs text-muted-foreground flex items-center gap-2"><UploadCloud className="w-4 h-4" />Upload photos<input type="file" accept="image/*" multiple className="hidden" onChange={onPhotos} /></label>
            {form.photos.length > 0 && <div className="grid grid-cols-4 gap-1.5 mt-2">{form.photos.map((p, i) => <div key={i} className="aspect-square rounded-lg overflow-hidden bg-secondary"><Image src={p} alt="" className="w-full h-full" fittingType="fill" /></div>)}</div>}
          </F>
          <label className="flex items-center gap-2 p-3 rounded-xl bg-secondary/60 border border-border">
            <input type="checkbox" checked={form.liquor_license} onChange={e => set('liquor_license', e.target.checked)} className="accent-primary" />
            <span className="text-sm">This venue serves alcohol</span>
          </label>
          {form.liquor_license && <F l="Liquor license number"><input className={input} value={form.license_number} onChange={e => set('license_number', e.target.value)} /></F>}
          <NextBtn onClick={saveDraft} disabled={!form.business_name || !form.city || saving} saving={saving} />
        </div>
      )}

      {step === 1 && (
        <div className="space-y-3">
          <F l="Representative name"><input className={input} value={form.representative_name} onChange={e => set('representative_name', e.target.value)} /></F>
          <F l="Contact email"><input className={input} value={form.contact_email} onChange={e => set('contact_email', e.target.value)} /></F>
          <F l="Contact phone"><input className={input} value={form.contact_phone} onChange={e => set('contact_phone', e.target.value)} /></F>
          <F l="Website (optional)"><input className={input} value={form.website} onChange={e => set('website', e.target.value)} /></F>
          <div className="grid grid-cols-3 gap-2">
            <F l="Instagram"><input className={input} value={form.social_links.instagram} onChange={e => setSocial('instagram', e.target.value)} placeholder="@handle" /></F>
            <F l="Facebook"><input className={input} value={form.social_links.facebook} onChange={e => setSocial('facebook', e.target.value)} placeholder="page" /></F>
            <F l="TikTok"><input className={input} value={form.social_links.tiktok} onChange={e => setSocial('tiktok', e.target.value)} placeholder="@handle" /></F>
          </div>
          <div className="flex gap-2 mt-2">
            <button onClick={() => setStep(0)} className="px-4 rounded-xl bg-secondary/60 border border-border"><ArrowLeft className="w-4 h-4" /></button>
            <NextBtn onClick={saveDraft} disabled={saving} saving={saving} className="flex-1" />
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          <div className="p-3 rounded-xl bg-primary/10 border border-primary/30 flex items-start gap-2">
            <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <p className="text-[11px] text-muted-foreground">Upload the documents relevant to your business. Not every business needs every document — our team will request more if needed. Documents are private and only reviewed by admins.</p>
          </div>
          <DocUpload applicantType="business" applicationId={appId} documentType="business_registration" documentLabel="Company registration" onUploaded={d => setDocs(x => [...x, d])} />
          <DocUpload applicantType="business" applicationId={appId} documentType="proof_of_address" documentLabel="Proof of address" onUploaded={d => setDocs(x => [...x, d])} />
          {form.liquor_license && <DocUpload applicantType="business" applicationId={appId} documentType="liquor_license" documentLabel="Liquor license" onUploaded={d => setDocs(x => [...x, d])} />}
          <DocUpload applicantType="business" applicationId={appId} documentType="id_copy" documentLabel="Representative ID" onUploaded={d => setDocs(x => [...x, d])} />
          <DocUpload applicantType="business" applicationId={appId} documentType="other" documentLabel="Other supporting doc" onUploaded={d => setDocs(x => [...x, d])} />
          {docs.length > 0 && <p className="text-[11px] text-emerald-400 flex items-center gap-1"><Check className="w-3 h-3" />{docs.length} document(s) uploaded</p>}
          <div className="flex gap-2 mt-2">
            <button onClick={() => setStep(1)} className="px-4 rounded-xl bg-secondary/60 border border-border"><ArrowLeft className="w-4 h-4" /></button>
            <button onClick={() => setStep(3)} className="flex-1 py-3 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-1">Continue <ArrowRight className="w-4 h-4" /></button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-3">
          <div className="p-4 rounded-2xl bg-card border border-border">
            <h2 className="font-display font-bold text-sm">{form.business_name}</h2>
          </div>
          <div className="p-3 rounded-xl bg-secondary/60 border border-border text-[11px] text-muted-foreground">
            By submitting you confirm the information is accurate. Submitting does <strong>not</strong> make your business verified — our team reviews every application. You remain responsible for complying with applicable South African laws, permits and venue rules.
          </div>
          <div className="flex gap-2">
            <button onClick={() => setStep(2)} className="px-4 rounded-xl bg-secondary/60 border border-border"><ArrowLeft className="w-4 h-4" /></button>
            <button onClick={submit} disabled={saving} className="flex-1 py-3 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}Submit application
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function F({ l, children }) { return <div className="space-y-1.5"><label className="text-xs font-semibold text-muted-foreground">{l}</label>{children}</div>; }
function NextBtn({ onClick, disabled, saving, className }) {
  return <button onClick={onClick} disabled={disabled} className={`py-3 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-1 disabled:opacity-50 ${className || 'w-full'}`}>
    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <>Continue <ArrowRight className="w-4 h-4" /></>}
  </button>;
}
