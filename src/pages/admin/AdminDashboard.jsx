import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listUsers } from '@/services/profiles';
import { listVenues } from '@/services/venues';
import { listEvents, listCommunityEvents } from '@/services/events';
import { listArtists } from '@/services/artists';
import { listPosts } from '@/services/posts';
import { listCheckIns } from '@/services/checkins';
import { listRewardTransactions } from '@/services/rewards';
import { listBusinessApplications } from '@/services/businesses';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import EmptyState from '@/components/EmptyState';
import AdminBusinessApps from '@/components/admin/AdminBusinessApps';
import AdminVerifications from '@/components/admin/AdminVerifications';
import AdminPlans from '@/components/admin/AdminPlans';
import AdminCommunity from '@/components/admin/AdminCommunity';
import AdminUsers from '@/components/admin/AdminUsers';
import AdminCampaigns from '@/components/admin/AdminCampaigns';
import AdminPromotionPricing from '@/components/admin/AdminPromotionPricing';
import AdminFeatured from '@/components/admin/AdminFeatured';
import { Shield, Users, Building2, BadgeCheck, CreditCard, Calendar, ArrowLeft, AlertTriangle, Megaphone, Star } from 'lucide-react';

const TABS = [
  { key: 'overview', label: 'Overview', icon: Shield },
  { key: 'businesses', label: 'Businesses', icon: Building2 },
  { key: 'verifications', label: 'Verifications', icon: BadgeCheck },
  { key: 'plans', label: 'Plans', icon: CreditCard },
  { key: 'promos', label: 'Ad Pricing', icon: Megaphone },
  { key: 'campaigns', label: 'Campaigns', icon: Megaphone },
  { key: 'featured', label: 'Featured', icon: Star },
  { key: 'community', label: 'Community', icon: Calendar },
  { key: 'users', label: 'Users', icon: Users },
];

export default function AdminDashboard() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  const [tab, setTab] = useState('overview');
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [u, v, e, a, p, c, tx, ba, ce] = await Promise.all([
          listUsers({ sort: '-created_date', limit: 200 }),
          listVenues({ sort: '-created_date', limit: 200 }),
          listEvents({ sort: '-created_date', limit: 200 }),
          listArtists({ sort: '-created_date', limit: 200 }),
          listPosts({ sort: '-created_date', limit: 200 }),
          listCheckIns({ sort: '-created_date', limit: 200 }),
          listRewardTransactions({ sort: '-created_date', limit: 200 }),
          listBusinessApplications({ sort: '-created_date', limit: 200 }),
          listCommunityEvents({ sort: '-created_date', limit: 200 }),
        ]);
        setCounts({
          users: u.length, venues: v.length, events: e.length, artists: a.length,
          posts: p.length, checkins: c.length, coins: tx.length,
          bizApps: ba.filter(x => ['submitted', 'under_review', 'more_info'].includes(x.status)).length,
          community: ce.length, pendingVenues: v.filter(x => !x.verified).length,
        });
      } finally { setLoading(false); }
    })();
  }, []);

  if (!user) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;
  if (user.role !== 'admin') return <div className="p-6"><EmptyState title="Admin access required" icon={Shield} /></div>;

  return (
    <div className="pb-10 px-4 pt-4 animate-fade-in">
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <button onClick={() => nav('/profile')} className="p-2 rounded-full bg-secondary/60"><ArrowLeft className="w-4 h-4" /></button>
          <h1 className="font-display font-extrabold text-xl flex items-center gap-2"><Shield className="w-5 h-5 text-primary" />Admin</h1>
        </div>
      </div>

      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {TABS.map(t => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-semibold ${tab === t.key ? 'bg-primary text-primary-foreground' : 'bg-secondary/60 border border-border text-muted-foreground'}`}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </button>
        ))}
      </div>

      <div className="mt-4">
        {tab === 'overview' && (
          <>
            {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : (
              <div className="grid grid-cols-3 gap-3">
                <Stat icon={Users} label="Users" value={counts.users} />
                <Stat icon={Building2} label="Venues" value={counts.venues} />
                <Stat icon={Calendar} label="Events" value={counts.events} />
                <Stat icon={BadgeCheck} label="Artists" value={counts.artists} />
                <Stat icon={Building2} label="Biz apps" value={counts.bizApps} />
                <Stat icon={Calendar} label="Community" value={counts.community} />
                <Stat icon={AlertTriangle} label="Pending venues" value={counts.pendingVenues} />
                <Stat icon={CreditCard} label="Check-ins" value={counts.checkins} />
              </div>
            )}
            <div className="mt-4 p-4 rounded-2xl bg-primary/10 border border-primary/30">
              <p className="text-sm font-semibold">Review queue</p>
              <p className="text-xs text-muted-foreground mt-1">{counts.bizApps} business application(s) and pending verifications are in the Businesses and Verifications tabs.</p>
            </div>
          </>
        )}
        {tab === 'businesses' && <AdminBusinessApps />}
        {tab === 'verifications' && <AdminVerifications />}
        {tab === 'plans' && <AdminPlans />}
        {tab === 'promos' && <AdminPromotionPricing />}
        {tab === 'campaigns' && <AdminCampaigns />}
        {tab === 'featured' && <AdminFeatured />}
        {tab === 'community' && <AdminCommunity />}
        {tab === 'users' && <AdminUsers />}
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, value }) {
  return (
    <div className="p-3 rounded-2xl bg-card border border-border">
      <Icon className="w-4 h-4 text-primary mb-1" />
      <p className="font-display font-bold text-lg">{value}</p>
      <p className="text-[10px] text-muted-foreground">{label}</p>
    </div>
  );
}
