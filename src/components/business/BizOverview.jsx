import { useEffect, useState } from 'react';
import { listEvents } from '@/services/events';
import { listBookings } from '@/services/bookings';
import { listCampaigns } from '@/services/promotions';
import { listStaffProfiles } from '@/services/artists';
import { listBusinessSubscriptions } from '@/services/subscriptions';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import StatusPill from '@/components/StatusPill';
import { Calendar, BookMarked, Megaphone, Users, CreditCard, Eye, TrendingUp, ArrowRight } from 'lucide-react';

export default function BizOverview({ venue, bizApp, onJump }) {
  const { user } = useCurrentUser();
  const [events, setEvents] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [staff, setStaff] = useState([]);
  const [sub, setSub] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [e, b, c, s, bs] = await Promise.all([
          listEvents({ where: { venue_id: venue.id }, sort: '-start_time', limit: 50 }),
          listBookings({ where: { venue_id: venue.id }, sort: '-created_date', limit: 50 }),
          listCampaigns({ where: { business_user_id: user.id }, sort: '-created_date', limit: 50 }),
          listStaffProfiles({ where: { venue_id: venue.id }, sort: '-created_date', limit: 50 }),
          listBusinessSubscriptions({ where: { business_user_id: user.id }, sort: '-created_date', limit: 5 }),
        ]);
        setEvents(e); setBookings(b); setCampaigns(c); setStaff(s); setSub(bs[0] || null);
      } finally { setLoading(false); }
    })();
  }, [venue.id]);

  const upcoming = events.filter(e => e.publication_status === 'published' && new Date(e.start_time) >= new Date());
  const pendingBookings = bookings.filter(b => b.status === 'pending');
  const pendingStaff = staff.filter(s => s.association_status === 'pending');
  const activeCampaigns = campaigns.filter(c => c.status === 'active' || c.status === 'pending_payment');
  const eventViews = events.reduce((s, e) => s + (e.views || 0), 0);

  if (loading) return <p className="text-sm text-muted-foreground">Loading overview…</p>;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Stat icon={CreditCard} label="Plan" value={sub?.plan_name || 'Free'} />
        <Stat icon={Users} label="Followers" value={venue.follower_count || 0} />
        <Stat icon={Calendar} label="Upcoming events" value={upcoming.length} />
        <Stat icon={BookMarked} label="Booking requests" value={pendingBookings.length} />
        <Stat icon={Megaphone} label="Active promos" value={activeCampaigns.length} />
        <Stat icon={Users} label="Staff requests" value={pendingStaff.length} />
        <Stat icon={Eye} label="Event views" value={eventViews} />
        <Stat icon={TrendingUp} label="Profile views" value={0} soon />
      </div>

      <div className="p-3 rounded-2xl bg-card border border-border">
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">Verification</span>
          <StatusPill status={venue.verified ? 'verified' : (bizApp?.status || 'none')} />
        </div>
        {!venue.verified && <p className="text-[11px] text-muted-foreground mt-2">Get verified to unlock booking tools, promotions and trust badges.</p>}
      </div>

      <div className="p-3 rounded-2xl bg-primary/10 border border-primary/30">
        <p className="text-sm font-semibold">Your next step</p>
        <p className="text-[11px] text-muted-foreground mt-1">Join → Get verified → Create your venue → Post events → Reach customers → Get bookings → Promote → See results.</p>
        <button onClick={() => onJump(venue.verified ? 'events' : 'venue')} className="w-full mt-2 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold flex items-center justify-center gap-1.5">
          {venue.verified ? 'Create an event' : 'Manage venue'} <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, value, soon }) {
  return (
    <div className="p-3 rounded-2xl bg-card border border-border">
      <Icon className="w-4 h-4 text-primary mb-1" />
      <p className="font-display font-bold text-lg">{value}</p>
      <p className="text-[10px] text-muted-foreground">{label}{soon && ' · soon'}</p>
    </div>
  );
}
