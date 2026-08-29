import { CUSTOMER_GENRES } from '@/lib/roles';
import { Check } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";
const label = "text-xs font-semibold text-muted-foreground";

function Field({ l, children }) {
  return <div className="space-y-1.5"><label className={label}>{l}</label>{children}</div>;
}

export default function ProfileFields({ type, data, setData }) {
  const set = (k, v) => setData(s => ({ ...s, [k]: v }));
  const toggleGenre = g => set('music_tastes', data.music_tastes?.includes(g) ? data.music_tastes.filter(x => x !== g) : [...(data.music_tastes || []), g]);

  if (type === 'user') {
    return (
      <div className="space-y-3">
        <Field l="Full name"><input className={input} value={data.display_name || ''} onChange={e => set('display_name', e.target.value)} placeholder="Your name" /></Field>
        <Field l="Username"><input className={input} value={data.username || ''} onChange={e => set('username', e.target.value.toLowerCase().replace(/\s/g, ''))} placeholder="username" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field l="Phone (optional)"><input className={input} value={data.phone || ''} onChange={e => set('phone', e.target.value)} placeholder="082…" /></Field>
          <Field l="Date of birth"><input type="date" className={input} value={data.date_of_birth || ''} onChange={e => set('date_of_birth', e.target.value)} /></Field>
        </div>
        <Field l="Music you love">
          <div className="flex flex-wrap gap-2">
            {CUSTOMER_GENRES.map(g => {
              const on = data.music_tastes?.includes(g);
              return <button key={g} type="button" onClick={() => toggleGenre(g)} className={`text-xs px-3 py-1.5 rounded-full border flex items-center gap-1 ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border text-muted-foreground'}`}>{on && <Check className="w-3 h-3" />}{g}</button>;
            })}
          </div>
        </Field>
      </div>
    );
  }

  if (type === 'business') {
    return (
      <div className="space-y-3">
        <Field l="Business name"><input className={input} value={data.business_name || ''} onChange={e => set('business_name', e.target.value)} placeholder="Legal business name" /></Field>
        <Field l="Your name (representative)"><input className={input} value={data.display_name || ''} onChange={e => set('display_name', e.target.value)} placeholder="Authorized person" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field l="Contact phone"><input className={input} value={data.contact_phone || ''} onChange={e => set('contact_phone', e.target.value)} placeholder="082…" /></Field>
          <Field l="City"><input className={input} value={data.city || ''} onChange={e => set('city', e.target.value)} placeholder="Pretoria" /></Field>
        </div>
        <p className="text-[11px] text-muted-foreground">You'll complete full business verification after this step.</p>
      </div>
    );
  }

  if (type === 'dj') {
    return (
      <div className="space-y-3">
        <Field l="Stage name"><input className={input} value={data.stage_name || ''} onChange={e => set('stage_name', e.target.value)} placeholder="DJ name" /></Field>
        <Field l="City"><input className={input} value={data.city || ''} onChange={e => set('city', e.target.value)} placeholder="Pretoria" /></Field>
        <Field l="Short bio"><textarea rows={2} className={input} value={data.bio || ''} onChange={e => set('bio', e.target.value)} placeholder="Tell fans about your sound" /></Field>
        <Field l="Genres">
          <div className="flex flex-wrap gap-2">
            {CUSTOMER_GENRES.map(g => {
              const on = data.music_tastes?.includes(g);
              return <button key={g} type="button" onClick={() => toggleGenre(g)} className={`text-xs px-3 py-1.5 rounded-full border flex items-center gap-1 ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border text-muted-foreground'}`}>{on && <Check className="w-3 h-3" />}{g}</button>;
            })}
          </div>
        </Field>
      </div>
    );
  }

  if (type === 'promoter') {
    return (
      <div className="space-y-3">
        <Field l="Your name"><input className={input} value={data.display_name || ''} onChange={e => set('display_name', e.target.value)} placeholder="Your name" /></Field>
        <Field l="Organization / promoter name"><input className={input} value={data.organization_name || ''} onChange={e => set('organization_name', e.target.value)} placeholder="e.g. Sunday Vibes Pty" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field l="Contact phone"><input className={input} value={data.contact_phone || ''} onChange={e => set('contact_phone', e.target.value)} placeholder="082…" /></Field>
          <Field l="City"><input className={input} value={data.city || ''} onChange={e => set('city', e.target.value)} placeholder="Pretoria" /></Field>
        </div>
      </div>
    );
  }

  // staff
  return (
    <div className="space-y-3">
      <Field l="Full name"><input className={input} value={data.full_name || ''} onChange={e => set('full_name', e.target.value)} placeholder="Your name" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field l="Phone"><input className={input} value={data.phone || ''} onChange={e => set('phone', e.target.value)} placeholder="082…" /></Field>
        <Field l="City"><input className={input} value={data.city || ''} onChange={e => set('city', e.target.value)} placeholder="Pretoria" /></Field>
      </div>
      <Field l="Experience (years)"><input type="number" min="0" className={input} value={data.experience_years || ''} onChange={e => set('experience_years', Number(e.target.value))} placeholder="2" /></Field>
      <p className="text-[11px] text-muted-foreground">You'll request association with a venue after this step.</p>
    </div>
  );
}
