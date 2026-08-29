import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { updateMyProfile } from '@/api/profile';
import { CITIES, GENRES } from '@/lib/nightlife';
import { NIGHTLIFE_INTERESTS, BUDGET_OPTIONS } from '@/lib/roles';
import { MapPin, Music2, Sparkles, Wallet, Check } from 'lucide-react';

const STEPS = [
  { key: 'location', label: 'Location', Icon: MapPin },
  { key: 'music', label: 'Music', Icon: Music2 },
  { key: 'interests', label: 'Interests', Icon: Sparkles },
  { key: 'budget', label: 'Budget', Icon: Wallet },
];

export default function Onboarding() {
  const { user, refetch } = useCurrentUser();
  const nav = useNavigate();
  const [step, setStep] = useState(0);
  const [city, setCity] = useState(user?.city || '');
  const [tastes, setTastes] = useState(user?.music_tastes || []);
  const [interests, setInterests] = useState(user?.nightlife_interests || []);
  const [budget, setBudget] = useState(user?.budget_preference || '');
  const [saving, setSaving] = useState(false);

  const toggle = (arr, set, v) => set(arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);
  const canNext = step === 0 ? !!city : step === 1 ? tastes.length > 0 : step === 2 ? interests.length > 0 : true;
  const current = STEPS[step];

  const finish = async () => {
    setSaving(true);
    try {
      await updateMyProfile({ city, music_tastes: tastes, nightlife_interests: interests, budget_preference: budget });
      await refetch();
      nav('/');
    } finally { setSaving(false); }
  };
  const next = () => step < STEPS.length - 1 ? setStep(step + 1) : finish();

  return (
    <div className="min-h-screen bg-background text-foreground px-5 py-8 max-w-md mx-auto animate-fade-in">
      <h1 className="font-display font-extrabold text-2xl">Welcome to <span className="bg-gradient-to-r from-primary to-magenta bg-clip-text text-transparent">VIBES</span></h1>
      <p className="text-sm text-muted-foreground mt-1">Let's personalize your nights out.</p>

      <div className="flex items-center gap-1.5 mt-6">
        {STEPS.map((s, i) => (
          <div key={s.key} className="flex-1">
            <div className={`h-1.5 rounded-full transition-colors ${i <= step ? 'bg-primary' : 'bg-secondary'}`} />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1.5">
        <current.Icon className="w-3.5 h-3.5 text-primary" />Step {step + 1} of {STEPS.length} · {current.label}
      </p>

      <div className="mt-6">
        {step === 0 && (
          <div>
            <label className="text-sm font-semibold">Your city</label>
            <div className="grid grid-cols-2 gap-2 mt-3">
              {CITIES.map(c => <button key={c} onClick={() => setCity(c)} className={`py-3 rounded-xl border text-sm font-medium ${city === c ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border'}`}>{c}</button>)}
            </div>
          </div>
        )}
        {step === 1 && (
          <div>
            <label className="text-sm font-semibold">Music you love</label>
            <p className="text-xs text-muted-foreground mt-0.5">Pick a few — we'll personalize your feed.</p>
            <div className="flex flex-wrap gap-2 mt-3">
              {GENRES.map(g => {
                const on = tastes.includes(g);
                return <button key={g} onClick={() => toggle(tastes, setTastes, g)} className={`text-xs px-3 py-1.5 rounded-full border flex items-center gap-1 ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border text-muted-foreground'}`}>{on && <Check className="w-3 h-3" />}{g}</button>;
              })}
            </div>
          </div>
        )}
        {step === 2 && (
          <div>
            <label className="text-sm font-semibold">Nightlife interests</label>
            <p className="text-xs text-muted-foreground mt-0.5">What kind of nights are you into?</p>
            <div className="flex flex-wrap gap-2 mt-3">
              {NIGHTLIFE_INTERESTS.map(i => {
                const on = interests.includes(i);
                return <button key={i} onClick={() => toggle(interests, setInterests, i)} className={`text-xs px-3 py-1.5 rounded-full border flex items-center gap-1 ${on ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border text-muted-foreground'}`}>{on && <Check className="w-3 h-3" />}{i}</button>;
              })}
            </div>
          </div>
        )}
        {step === 3 && (
          <div>
            <label className="text-sm font-semibold">Budget preference <span className="text-muted-foreground font-normal">(optional)</span></label>
            <p className="text-xs text-muted-foreground mt-0.5">Helps us suggest venues in your range.</p>
            <div className="grid grid-cols-2 gap-2 mt-3">
              {BUDGET_OPTIONS.map(b => <button key={b} onClick={() => setBudget(b)} className={`py-3 rounded-xl border text-sm font-medium ${budget === b ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border'}`}>{b}</button>)}
            </div>
          </div>
        )}
      </div>

      <button onClick={next} disabled={!canNext || saving} className="w-full mt-10 py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold disabled:opacity-50">
        {saving ? 'Saving…' : step === STEPS.length - 1 ? 'Start exploring' : 'Continue'}
      </button>
    </div>
  );
}
