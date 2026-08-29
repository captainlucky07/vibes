import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { uploadFile } from '@/services/storage';
import { signOut } from '@/services/auth';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import { GENRES } from '@/lib/nightlife';
import { NIGHTLIFE_INTERESTS, BUDGET_OPTIONS } from '@/lib/roles';
import { useActivatedRoles, ROLE_LABELS } from '@/hooks/useActivatedRoles';
import { useToast } from '@/components/ui/use-toast';
import { updateMyProfile, deactivateMyAccount } from '@/api/profile';
import { Camera, Save, Loader2, ShieldAlert, ArrowLeft, Check, Building2, Music2, Megaphone, Users, User, ShieldCheck, ArrowRight, Shield } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";
const ROLE_ICONS = { user: User, business: Building2, dj: Music2, promoter: Megaphone, staff: Users, admin: Shield };

export default function Settings() {
  const { user, refetch } = useCurrentUser();
  const { roles } = useActivatedRoles();
  const nav = useNavigate();
  const [form, setForm] = useState({
    display_name: user?.display_name || '', username: user?.username || '', phone: user?.phone || '',
    date_of_birth: user?.date_of_birth || '', city: user?.city || '', bio: user?.bio || '',
    avatar_url: user?.avatar_url || '', music_tastes: user?.music_tastes || [],
    nightlife_interests: user?.nightlife_interests || [], budget_preference: user?.budget_preference || '',
  });
  const [saving, setSaving] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [reason, setReason] = useState('');
  const { toast } = useToast();

  if (!user) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;

  const set = (k, v) => setForm(s => ({ ...s, [k]: v }));
  const toggle = (k, v) => set(k, form[k].includes(v) ? form[k].filter(x => x !== v) : [...form[k], v]);

  const onAvatar = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    const { file_url } = await uploadFile(f);
    set('avatar_url', file_url);
  };

  const save = async () => {
    setSaving(true);
    try {
      await updateMyProfile(form);
      await refetch();
      toast({ title: 'Profile saved', description: 'Your details have been updated.' });
      nav('/profile');
    } catch (e) {
      toast({ title: 'Could not save', description: e?.message || 'Please try again.', variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const deactivate = async () => {
    setDeactivating(true);
    try {
      await deactivateMyAccount(reason);
      await signOut();
      window.location.href = '/login';
    } catch (e) {
      toast({ title: 'Could not deactivate', description: e?.message || 'Please try again.', variant: 'destructive' });
      setDeactivating(false);
    }
  };

  return (
    <div className="pb-10 px-4 pt-4 animate-fade-in">
      <div className="flex items-center gap-3 mb-5">
        <button onClick={() => nav('/profile')} className="p-2 rounded-full bg-secondary/60"><ArrowLeft className="w-4 h-4" /></button>
        <h1 className="font-display font-extrabold text-xl">Settings</h1>
      </div>

      <div className="flex flex-col items-center mb-6">
        <div className="relative">
          <div className="w-24 h-24 rounded-2xl overflow-hidden border-4 border-background bg-secondary">
            {form.avatar_url ? <Image src={form.avatar_url} alt="" className="w-full h-full" fittingType="fill" /> : <div className="w-full h-full flex items-center justify-center text-3xl font-bold">{(form.display_name || 'U')[0]}</div>}
          </div>
          <label className="absolute -bottom-1 -right-1 p-2 rounded-full bg-primary text-primary-foreground cursor-pointer">
            <Camera className="w-4 h-4" /><input type="file" accept="image/*" className="hidden" onChange={onAvatar} />
          </label>
        </div>
      </div>

      <Section title="Profile">
        <Field l="Display name"><input className={input} value={form.display_name} onChange={e => set('display_name', e.target.value)} /></Field>
        <Field l="Username"><input className={input} value={form.username} onChange={e => set('username', e.target.value.toLowerCase().replace(/\s/g, ''))} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field l="Phone"><input className={input} value={form.phone} onChange={e => set('phone', e.target.value)} /></Field>
          <Field l="Date of birth"><input type="date" className={input} value={form.date_of_birth} onChange={e => set('date_of_birth', e.target.value)} /></Field>
        </div>
        <Field l="City"><input className={input} value={form.city} onChange={e => set('city', e.target.value)} /></Field>
        <Field l="Bio"><textarea rows={2} className={input} value={form.bio} onChange={e => set('bio', e.target.value)} /></Field>
      </Section>

      <Section title="Preferences">
        <Field l="Music tastes">
          <div className="flex flex-wrap gap-2">
            {GENRES.map(g => { const on = form.music_tastes.includes(g); return <button key={g} onClick={() => toggle('music_tastes', g)} className={`text-xs px-3 py-1.5 rounded-full border flex items-center gap-1 ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border'}`}>{on && <Check className="w-3 h-3" />}{g}</button>; })}
          </div>
        </Field>
        <Field l="Nightlife interests">
          <div className="flex flex-wrap gap-2">
            {NIGHTLIFE_INTERESTS.map(i => { const on = form.nightlife_interests.includes(i); return <button key={i} onClick={() => toggle('nightlife_interests', i)} className={`text-xs px-3 py-1.5 rounded-full border flex items-center gap-1 ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border'}`}>{on && <Check className="w-3 h-3" />}{i}</button>; })}
          </div>
        </Field>
        <Field l="Budget preference">
          <div className="grid grid-cols-2 gap-2">
            {BUDGET_OPTIONS.map(b => <button key={b} onClick={() => set('budget_preference', b)} className={`py-2.5 rounded-xl border text-sm font-medium ${form.budget_preference === b ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border'}`}>{b}</button>)}
          </div>
        </Field>
      </Section>

      <button onClick={save} disabled={saving} className="w-full mt-6 py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold disabled:opacity-50 flex items-center justify-center gap-2">
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Save changes
      </button>

      <Section title="Your roles">
        <p className="text-[11px] text-muted-foreground -mt-1">Roles are granted by registering a business or getting verified as an artist, promoter or staff — they can't be self-assigned. Admin is assigned by the platform.</p>
        <div className="flex flex-wrap gap-2">
          {roles.map(r => {
            const Icon = ROLE_ICONS[r] || User;
            return <span key={r} className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-secondary/60 border border-border text-xs font-semibold"><Icon className="w-3.5 h-3.5 text-primary" />{ROLE_LABELS[r] || r}</span>;
          })}
        </div>
        {roles.includes('business')
          ? <button onClick={() => nav('/business')} className="w-full text-left p-3 rounded-xl bg-secondary/60 border border-border text-sm flex items-center gap-2"><Building2 className="w-4 h-4 text-primary" />Business dashboard<ArrowRight className="w-4 h-4 ml-auto text-muted-foreground" /></button>
          : <button onClick={() => nav('/business/register')} className="w-full text-left p-3 rounded-xl bg-secondary/60 border border-border text-sm flex items-center gap-2"><Building2 className="w-4 h-4 text-primary" />Register a business<ArrowRight className="w-4 h-4 ml-auto text-muted-foreground" /></button>}
      </Section>

      <Section title="Business & verification">
        <div className="p-4 rounded-xl bg-gradient-to-r from-primary/15 to-magenta/10 border border-primary/30">
          <p className="text-sm font-semibold flex items-center gap-1.5"><Building2 className="w-4 h-4 text-primary" />Are you a business or industry professional?</p>
          <p className="text-[11px] text-muted-foreground mt-1">Register your venue or business to manage events, promotions and verification.</p>
          <button onClick={() => nav('/business/register')} className="w-full mt-3 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold flex items-center justify-center gap-1.5"><Building2 className="w-4 h-4" />Register your business</button>
        </div>
        <button onClick={() => nav('/verification')} className="w-full text-left p-3 rounded-xl bg-secondary/60 border border-border text-sm flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-primary" />Verification center<ArrowRight className="w-4 h-4 ml-auto text-muted-foreground" /></button>
      </Section>

      <Section title="Security">
        <button onClick={() => nav('/forgot-password')} className="w-full text-left p-3 rounded-xl bg-secondary/60 border border-border text-sm">Change password</button>
      </Section>

      <Section title="Account">
        <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/30">
          <p className="text-sm font-semibold text-destructive flex items-center gap-1.5"><ShieldAlert className="w-4 h-4" />Deactivate account</p>
          <p className="text-[11px] text-muted-foreground mt-1">Your account will be hidden and you'll be logged out. This replaces permanent deletion (contact support to fully erase your data).</p>
          <input className={input + ' mt-2'} placeholder="Reason (optional)" value={reason} onChange={e => setReason(e.target.value)} />
          <button onClick={deactivate} disabled={deactivating} className="w-full mt-2 py-2.5 rounded-xl bg-destructive text-destructive-foreground font-semibold text-sm disabled:opacity-50">
            {deactivating ? 'Deactivating…' : 'Deactivate my account'}
          </button>
        </div>
      </Section>
    </div>
  );
}

function Section({ title, children }) {
  return <div className="mt-5"><h2 className="font-display font-bold text-sm mb-2">{title}</h2><div className="space-y-3">{children}</div></div>;
}
function Field({ l, children }) {
  return <div className="space-y-1.5"><label className="text-xs font-semibold text-muted-foreground">{l}</label>{children}</div>;
}
