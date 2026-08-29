import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listVenues } from '@/services/venues';
import { listBusinessApplications } from '@/services/businesses';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { Building2, ArrowLeft, Check, LayoutGrid, Store, Calendar, BookMarked, Image as ImageIcon, Megaphone, CreditCard, BarChart3, Users, Settings as SettingsIcon } from 'lucide-react';
import BizOverview from '@/components/business/BizOverview';
import BizVenue from '@/components/business/BizVenue';
import BizEvents from '@/components/business/BizEvents';
import BizBookings from '@/components/business/BizBookings';
import BizContent from '@/components/business/BizContent';
import BizPromotions from '@/components/business/BizPromotions';
import BizSubscription from '@/components/business/BizSubscription';
import BizAnalytics from '@/components/business/BizAnalytics';
import BizStaff from '@/components/business/BizStaff';
import BizSettings from '@/components/business/BizSettings';

const SECTIONS = [
  { key: 'overview', label: 'Overview', icon: LayoutGrid },
  { key: 'venue', label: 'Venue', icon: Store },
  { key: 'events', label: 'Events', icon: Calendar },
  { key: 'bookings', label: 'Bookings', icon: BookMarked },
  { key: 'content', label: 'Content', icon: ImageIcon },
  { key: 'promotions', label: 'Promotions', icon: Megaphone },
  { key: 'subscription', label: 'Subscription', icon: CreditCard },
  { key: 'analytics', label: 'Analytics', icon: BarChart3 },
  { key: 'staff', label: 'Staff', icon: Users },
  { key: 'settings', label: 'Settings', icon: SettingsIcon },
];

export default function BusinessDashboard() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  const [venue, setVenue] = useState(null);
  const [bizApp, setBizApp] = useState(null);
  const [loading, setLoading] = useState(true);
  const [section, setSection] = useState('overview');

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [v, ba] = await Promise.all([
        listVenues({ where: { owner_id: user.id }, sort: '-created_date', limit: 10 }),
        listBusinessApplications({ where: { owner_id: user.id }, sort: '-created_date', limit: 5 }),
      ]);
      setVenue(v[0] || null);
      setBizApp(ba[0] || null);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [user?.id]);

  if (!user) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;
  if (loading) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;

  if (!venue) {
    return (
      <div className="pb-10 px-4 pt-4 animate-fade-in">
        <div className="flex items-center gap-3 mb-5">
          <button onClick={() => nav('/profile')} className="p-2 rounded-full bg-secondary/60"><ArrowLeft className="w-4 h-4" /></button>
          <h1 className="font-display font-extrabold text-xl">Business</h1>
        </div>
        <div className="space-y-3">
          {bizApp ? (
            <div className="p-4 rounded-2xl bg-card border border-border">
              <p className="text-sm font-semibold">{bizApp.business_name}</p>
              <div className="flex items-center justify-between mt-2"><span className="text-xs text-muted-foreground">Application status</span><StatusPill status={bizApp.status} /></div>
              {bizApp.admin_feedback && <p className="text-[11px] text-muted-foreground mt-2 p-2 rounded-lg bg-secondary/60">{bizApp.admin_feedback}</p>}
              <button onClick={() => nav('/business/register')} className="w-full mt-3 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold">Continue application</button>
            </div>
          ) : (
            <EmptyState title="No business yet" subtitle="Register your business, get verified, and manage your venue." icon={Building2} />
          )}
          <button onClick={() => nav('/business/register')} className="w-full py-3.5 rounded-xl bg-primary text-primary-foreground font-semibold">Register your business</button>
        </div>
      </div>
    );
  }

  const reload = async () => { const v = await listVenues({ where: { owner_id: user.id }, sort: '-created_date', limit: 10 }); setVenue(v[0] || null); };

  return (
    <div className="pb-10 animate-fade-in">
      <div className="px-4 pt-4">
        <div className="flex items-center gap-3 mb-3">
          <button onClick={() => nav('/profile')} className="p-2 rounded-full bg-secondary/60"><ArrowLeft className="w-4 h-4" /></button>
          <h1 className="font-display font-extrabold text-xl">Business</h1>
        </div>
        <div className="p-3 rounded-2xl bg-card border border-border flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl overflow-hidden bg-secondary shrink-0">{venue.logo_url && <Image src={venue.logo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5"><h2 className="font-display font-bold truncate">{venue.name}</h2>{venue.verified && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}</div>
            <p className="text-[11px] text-muted-foreground capitalize">{venue.type} · {venue.city} · {venue.verified ? 'Verified' : 'Unverified'}</p>
          </div>
        </div>
      </div>

      <div className="flex gap-1.5 overflow-x-auto no-scrollbar px-4 mt-3 pb-1">
        {SECTIONS.map(s => (
          <button key={s.key} onClick={() => setSection(s.key)} className={`shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-semibold ${section === s.key ? 'bg-primary text-primary-foreground' : 'bg-secondary/60 border border-border text-muted-foreground'}`}>
            <s.icon className="w-3.5 h-3.5" />{s.label}
          </button>
        ))}
      </div>

      <div className="px-4 mt-3">
        {section === 'overview' && <BizOverview venue={venue} bizApp={bizApp} onJump={setSection} />}
        {section === 'venue' && <BizVenue venue={venue} onSaved={reload} />}
        {section === 'events' && <BizEvents venue={venue} />}
        {section === 'bookings' && <BizBookings venue={venue} />}
        {section === 'content' && <BizContent venue={venue} />}
        {section === 'promotions' && <BizPromotions venue={venue} />}
        {section === 'subscription' && <BizSubscription venue={venue} />}
        {section === 'analytics' && <BizAnalytics venue={venue} />}
        {section === 'staff' && <BizStaff venue={venue} />}
        {section === 'settings' && <BizSettings venue={venue} bizApp={bizApp} />}
      </div>
    </div>
  );
}
