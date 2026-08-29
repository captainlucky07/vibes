import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listVenues } from '@/services/venues';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import VibeBadge from '@/components/VibeBadge';
import EmptyState from '@/components/EmptyState';
import { MapPin, BadgeCheck, LayoutGrid, Map as MapIcon } from 'lucide-react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const dotIcon = L.divIcon({ html: '<div style="width:14px;height:14px;border-radius:9999px;background:hsl(271 91% 65%);box-shadow:0 0 0 4px hsl(271 91% 65% / .3)"></div>', className: '', iconSize: [14, 14] });

function VenueTile({ v, distance }) {
  const nav = useNavigate();
  return (
    <button onClick={() => nav(`/venue/${v.id}`)} className="relative rounded-2xl overflow-hidden h-40 text-left">
      <Image src={v.cover_url || v.photos?.[0]} alt={v.name} className="w-full h-full" fittingType="fill" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 to-transparent" />
      <div className="absolute top-2 right-2"><VibeBadge score={v.vibe_score} /></div>
      <div className="absolute bottom-2 left-3 right-3">
        <div className="flex items-center gap-1"><span className="font-display font-bold text-white text-sm truncate">{v.name}</span>{v.verified && <BadgeCheck className="w-3.5 h-3.5 text-primary" />}</div>
        <span className="text-[10px] text-white/70 capitalize">{v.type} · {v.city}{distance != null ? ` · ${distance}` : ''}</span>
      </div>
    </button>
  );
}

export default function Venues() {
  const { user } = useCurrentUser();
  const [venues, setVenues] = useState([]);
  const [view, setView] = useState('grid');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try { setVenues(await listVenues({ sort: '-vibe_score', limit: 80 })); } finally { setLoading(false); }
    })();
  }, []);

  const city = user?.city || 'Pretoria';
  const cityVenues = venues.filter(v => !v.city || v.city === city);
  const withCoords = cityVenues.filter(v => v.lat != null && v.lng != null);
  const center = withCoords.length
    ? [withCoords.reduce((s, v) => s + v.lat, 0) / withCoords.length, withCoords.reduce((s, v) => s + v.lng, 0) / withCoords.length]
    : [-25.7479, 28.2293];

  return (
    <div className="pb-6 animate-fade-in">
      <div className="px-4 pt-4 flex items-center justify-between">
        <h1 className="font-display font-extrabold text-2xl">Venues</h1>
        <div className="flex bg-secondary/60 border border-border rounded-full p-0.5">
          <button onClick={() => setView('grid')} className={`p-1.5 rounded-full ${view === 'grid' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}><LayoutGrid className="w-4 h-4" /></button>
          <button onClick={() => setView('map')} className={`p-1.5 rounded-full ${view === 'map' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}><MapIcon className="w-4 h-4" /></button>
        </div>
      </div>

      {loading ? <p className="text-sm text-muted-foreground px-4 mt-4">Loading…</p> : view === 'grid' ? (
        <div className="px-4 mt-4 grid grid-cols-2 gap-3">
          {cityVenues.length ? cityVenues.map(v => <VenueTile key={v.id} v={v} />) : <EmptyState title="No venues yet" subtitle="We're expanding here soon." icon={MapPin} />}
        </div>
      ) : (
        <div className="px-4 mt-4">
          <div className="rounded-2xl overflow-hidden border border-border h-[70vh]">
            <MapContainer center={center} zoom={12} className="w-full h-full" style={{ background: '#0a0a0f' }}>
              <TileLayer url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png" attribution="&copy; OpenStreetMap &copy; CARTO" />
              {withCoords.map(v => (
                <Marker key={v.id} position={[v.lat, v.lng]} icon={dotIcon}>
                  <Popup><b>{v.name}</b><br />{v.type}</Popup>
                </Marker>
              ))}
            </MapContainer>
          </div>
        </div>
      )}
    </div>
  );
}
