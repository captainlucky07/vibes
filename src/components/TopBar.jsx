import { useNavigate } from 'react-router-dom';
import { MapPin, Coins } from 'lucide-react';
import { useCurrentUser } from '@/hooks/useCurrentUser';

export default function TopBar() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  return (
    <header className="sticky top-0 z-30 bg-background/80 backdrop-blur-xl border-b border-border">
      <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between">
        <button onClick={() => nav('/')} className="flex items-center gap-2">
          <span className="font-display font-extrabold text-lg tracking-tight bg-gradient-to-r from-primary to-magenta bg-clip-text text-transparent">VIBES</span>
        </button>
        <div className="flex items-center gap-3 text-sm">
          <button onClick={() => nav(user?.city ? '/' : '/onboarding')} className="flex items-center gap-1 text-muted-foreground">
            <MapPin className="w-3.5 h-3.5" />
            <span className="text-foreground font-medium">{user?.city || 'Set city'}</span>
          </button>
          <button onClick={() => nav('/profile')} className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary/60 border border-border">
            <Coins className="w-3.5 h-3.5 text-gold" />
            <span className="font-semibold">{user?.coin_balance || 0}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
