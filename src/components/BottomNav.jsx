import { NavLink } from 'react-router-dom';
import { Home, Compass, Calendar, Activity as ActivityIcon, User } from 'lucide-react';

const items = [
  { to: '/', icon: Home, label: 'Tonight', end: true },
  { to: '/discover', icon: Compass, label: 'Discover' },
  { to: '/events', icon: Calendar, label: 'Events' },
  { to: '/activity', icon: ActivityIcon, label: 'Activity' },
  { to: '/profile', icon: User, label: 'Profile' },
];

export default function BottomNav() {
  return (
    <nav className="fixed bottom-0 inset-x-0 z-30 bg-background/90 backdrop-blur-xl border-t border-border">
      <div className="max-w-2xl mx-auto grid grid-cols-5">
        {items.map(i => (
          <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => `flex flex-col items-center justify-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors ${isActive ? 'text-primary' : 'text-muted-foreground'}`}>
            {({ isActive }) => (<><i.icon className={`w-5 h-5 transition-transform ${isActive ? 'scale-110' : ''}`} />{i.label}</>)}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
