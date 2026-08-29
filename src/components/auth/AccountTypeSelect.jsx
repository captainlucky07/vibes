import { User, Building2, Music2, Megaphone, Users, Check } from 'lucide-react';
import { ACCOUNT_TYPES } from '@/lib/roles';

const ICONS = { user: User, business: Building2, dj: Music2, promoter: Megaphone, staff: Users };

export default function AccountTypeSelect({ value, onChange }) {
  return (
    <div className="space-y-2.5">
      {ACCOUNT_TYPES.map(t => {
        const Icon = ICONS[t.key];
        const on = value === t.key;
        return (
          <button key={t.key} type="button" onClick={() => onChange(t.key)}
            className={`w-full flex items-center gap-3 p-4 rounded-2xl border text-left transition-all ${on ? 'bg-primary/10 border-primary ring-1 ring-primary' : 'bg-secondary/40 border-border hover:border-primary/40'}`}>
            <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${on ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'}`}>
              <Icon className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-display font-bold text-sm">{t.label}</p>
              <p className="text-[11px] text-muted-foreground leading-snug">{t.desc}</p>
            </div>
            {on && <Check className="w-4 h-4 text-primary shrink-0" />}
          </button>
        );
      })}
    </div>
  );
}
