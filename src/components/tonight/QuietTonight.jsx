import { useNavigate } from 'react-router-dom';
import { Moon, CalendarDays, MapPin, Building2 } from 'lucide-react';

export default function QuietTonight({ city }) {
  const nav = useNavigate();
  return (
    <div className="px-4 mt-8 text-center animate-fade-in">
      <div className="w-16 h-16 rounded-full bg-secondary/60 flex items-center justify-center mx-auto mb-3">
        <Moon className="w-7 h-7 text-muted-foreground" />
      </div>
      <h2 className="font-display font-bold text-lg">Quiet tonight in {city}?</h2>
      <p className="text-sm text-muted-foreground mt-1 max-w-xs mx-auto">
        No live nightlife matching your filters right now. Here are other ways to find your night.
      </p>
      <div className="grid grid-cols-3 gap-2 mt-4 max-w-sm mx-auto">
        <button onClick={() => nav('/events')} className="p-3 rounded-xl bg-card border border-border text-center">
          <CalendarDays className="w-5 h-5 mx-auto text-primary" /><span className="text-[10px] mt-1 block">Upcoming</span>
        </button>
        <button onClick={() => nav('/venues')} className="p-3 rounded-xl bg-card border border-border text-center">
          <Building2 className="w-5 h-5 mx-auto text-primary" /><span className="text-[10px] mt-1 block">Venues</span>
        </button>
        <button onClick={() => nav('/discover')} className="p-3 rounded-xl bg-card border border-border text-center">
          <MapPin className="w-5 h-5 mx-auto text-primary" /><span className="text-[10px] mt-1 block">Discover</span>
        </button>
      </div>
    </div>
  );
}
