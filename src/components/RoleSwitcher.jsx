import { useNavigate } from 'react-router-dom';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { updateMyProfile } from '@/api/profile';
import { User, Building2, Music2, Megaphone, Users } from 'lucide-react';

const ICONS = { user: User, business: Building2, dj: Music2, promoter: Megaphone, staff: Users };
const ROUTES = {
  user: '/', business: '/business', dj: '/artist/dashboard',
  promoter: '/promoter/dashboard', staff: '/staff/dashboard',
};

export default function RoleSwitcher({ roles }) {
  const { user, refetch } = useCurrentUser();
  const nav = useNavigate();
  if (!user || roles.length <= 1) return null;

  const switchTo = async (key) => {
    await updateMyProfile({ primary_role: key });
    await refetch();
    nav(ROUTES[key] || '/');
  };

  return (
    <div className="p-3 rounded-2xl bg-card border border-border">
      <p className="text-[10px] text-muted-foreground uppercase tracking-wide mb-2">Switch role</p>
      <div className="flex flex-wrap gap-2">
        {roles.map(key => {
          const Icon = ICONS[key] || User;
          const active = (user.primary_role || 'user') === key;
          return (
            <button key={key} onClick={() => switchTo(key)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold capitalize border transition-colors ${active ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary/60 border-border text-muted-foreground'}`}>
              <Icon className="w-3.5 h-3.5" />{key === 'user' ? 'Customer' : key}
            </button>
          );
        })}
      </div>
    </div>
  );
}
