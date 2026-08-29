import { MapPin, ChevronDown, Radio, Locate } from 'lucide-react';
import { CITIES } from '@/lib/nightlife';
import { format } from 'date-fns';

export default function TonightHeader({ city, liveCount, onCityChange, onLocate, locating }) {
  return (
    <div className="px-4 pt-4">
      <p className="text-xs text-muted-foreground">{format(new Date(), 'EEEE d MMMM')}</p>
      <div className="flex items-center justify-between mt-0.5">
        <h1 className="font-display font-extrabold text-2xl">
          Tonight in <span className="bg-gradient-to-r from-primary to-magenta bg-clip-text text-transparent">{city}</span>
        </h1>
        {liveCount > 0 && (
          <span className="text-[10px] font-bold px-2 py-1 rounded-full bg-magenta text-white flex items-center gap-1 animate-pulse-glow">
            <Radio className="w-3 h-3" />{liveCount} LIVE
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 mt-3">
        <div className="relative flex-1">
          <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <select
            value={city}
            onChange={(e) => onCityChange(e.target.value)}
            className="w-full pl-9 pr-8 py-2.5 rounded-xl bg-card border border-border text-sm font-medium appearance-none focus:outline-none focus:ring-2 focus:ring-primary/40"
          >
            {CITIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
        </div>
        <button
          onClick={onLocate}
          disabled={locating}
          className="p-2.5 rounded-xl bg-card border border-border text-muted-foreground hover:text-primary transition-colors disabled:opacity-50"
          title="Use my location"
        >
          <Locate className={`w-4 h-4 ${locating ? 'animate-pulse' : ''}`} />
        </button>
      </div>
    </div>
  );
}
