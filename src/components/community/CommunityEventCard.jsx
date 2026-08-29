import { useNavigate } from 'react-router-dom';
import { Home, Users, Clock, MapPin } from 'lucide-react';
import { format } from 'date-fns';

export default function CommunityEventCard({ event }) {
  const nav = useNavigate();
  const isHouse = ['house_party', 'birthday', 'private_gathering'].includes(event.event_type);
  const label = isHouse ? 'HOUSE PARTY' : 'COMMUNITY EVENT';
  const date = new Date(event.start_time);
  return (
    <button onClick={() => nav('/community')} className="relative w-64 shrink-0 text-left rounded-2xl overflow-hidden bg-card border border-border p-3">
      <div className="flex items-center gap-1.5 mb-2">
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isHouse ? 'bg-magenta/20 text-magenta' : 'bg-primary/20 text-primary'} flex items-center gap-1`}>
          <Home className="w-3 h-3" />{label}
        </span>
      </div>
      <h3 className="font-display font-bold text-sm line-clamp-1">{event.title}</h3>
      <p className="text-[10px] text-muted-foreground mt-1 flex items-center gap-1"><Clock className="w-3 h-3" />{format(date, 'EEE d MMM · HH:mm')}</p>
      {event.location_text && <p className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1"><MapPin className="w-3 h-3" />{event.location_text}</p>}
      {event.capacity && <p className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1"><Users className="w-3 h-3" />Cap {event.capacity}</p>}
    </button>
  );
}
