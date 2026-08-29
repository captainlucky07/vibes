export const GENRES = ['Amapiano', 'Afro House', 'Deep House', 'Soulful House', 'Hip Hop', 'Gqom', 'Techno', 'R&B', 'Afro Pop', 'Jazz', 'Kwaito', 'Open Format'];
export const CITIES = ['Pretoria', 'Johannesburg', 'Cape Town', 'Durban'];

export function vibeInfo(score) {
  if (score == null) return { label: '—', dot: 'bg-muted-foreground', text: 'text-muted-foreground' };
  if (score >= 85) return { label: 'Packed', dot: 'bg-magenta', text: 'text-magenta' };
  if (score >= 65) return { label: 'Trending', dot: 'bg-gold', text: 'text-gold' };
  if (score >= 40) return { label: 'Busy', dot: 'bg-primary', text: 'text-primary' };
  if (score >= 20) return { label: 'Moderate', dot: 'bg-emerald-400', text: 'text-emerald-400' };
  return { label: 'Quiet', dot: 'bg-muted-foreground', text: 'text-muted-foreground' };
}

export function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function formatDistance(km) {
  if (km == null) return '';
  if (km < 1) return `${Math.round(km * 1000)}m`;
  return `${km.toFixed(1)}km`;
}

export function isSameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
