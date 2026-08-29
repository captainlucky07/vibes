import { useLocation, useNavigate } from 'react-router-dom';
import { Home, Compass } from 'lucide-react';

export default function PageNotFound() {
  const location = useLocation();
  const nav = useNavigate();
  const pageName = location.pathname;

  return (
    <div className="min-h-screen flex items-center justify-center px-6 bg-background text-foreground">
      <div className="max-w-sm w-full text-center space-y-6 animate-fade-in">
        <div className="space-y-1">
          <p className="font-display font-extrabold text-6xl bg-gradient-to-r from-primary to-magenta bg-clip-text text-transparent">404</p>
          <div className="h-0.5 w-12 bg-border mx-auto" />
        </div>
        <div className="space-y-2">
          <h1 className="font-display font-bold text-xl">Page not found</h1>
          <p className="text-sm text-muted-foreground">
            <span className="text-foreground font-medium">{pageName}</span> doesn&apos;t exist.
          </p>
        </div>
        <div className="flex gap-2 justify-center">
          <button onClick={() => nav('/')} className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold">
            <Home className="w-4 h-4" /> Tonight
          </button>
          <button onClick={() => nav('/discover')} className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm font-semibold">
            <Compass className="w-4 h-4" /> Discover
          </button>
        </div>
      </div>
    </div>
  );
}
