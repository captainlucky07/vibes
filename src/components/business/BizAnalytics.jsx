import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import EmptyState from '@/components/EmptyState';
import { Eye, Heart, Share2, Bookmark, Users, Calendar, ImageIcon, BookMarked, Megaphone, TrendingUp, BarChart3 } from 'lucide-react';

export default function BizAnalytics({ venue }) {
  const { user } = useCurrentUser();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [events, posts, checkins, follows, bookings, campaigns] = await Promise.all([
          base44.entities.Event.filter({ venue_id: venue.id }, '-start_time', 100),
          base44.entities.Post.filter({ venue_id: venue.id, status: 'active' }, '-created_date', 100),
          base44.entities.CheckIn.filter({ venue_id: venue.id }, '-created_date', 200),
          base44.entities.Follow.filter({ target_type: 'venue', target_id: venue.id }, '-created_date', 200),
          base44.entities.Booking.filter({ venue_id: venue.id }, '-created_date', 100),
          base44.entities.Campaign.filter({ business_user_id: user.id, status: 'active' }, '-created_date', 50),
        ]);
        setData({
          followers: follows.length, events: events.length, posts: posts.length, checkins: checkins.length,
          eventViews: events.reduce((s, e) => s + (e.views || 0), 0),
          eventSaves: events.reduce((s, e) => s + (e.saves || 0), 0),
          eventShares: events.reduce((s, e) => s + (e.shares || 0), 0),
          bookings: bookings.length, pendingBookings: bookings.filter(b => b.status === 'pending').length,
          campaigns: campaigns.length, postLikes: posts.reduce((s, p) => s + (p.likes_count || 0), 0),
        });
      } finally { setLoading(false); }
    })();
  }, [venue.id]);

  if (loading) return <p className="text-sm text-muted-foreground">Loading analytics…</p>;
  if (!data) return null;

  const hasData = data.followers + data.events + data.posts + data.checkins + data.eventViews + data.bookings > 0;

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-muted-foreground">Real numbers from your activity. Detailed view-tracking (profile views, content views) launches soon — zeros below are real, not hidden.</p>
      <div className="grid grid-cols-2 gap-3">
        <Card icon={Users} label="Followers" value={data.followers} />
        <Card icon={Eye} label="Profile views" value={0} soon />
        <Card icon={Calendar} label="Event views" value={data.eventViews} />
        <Card icon={ImageIcon} label="Content views" value={0} soon />
        <Card icon={Heart} label="Post likes" value={data.postLikes} />
        <Card icon={Share2} label="Event shares" value={data.eventShares} />
        <Card icon={Bookmark} label="Event saves" value={data.eventSaves} />
        <Card icon={BookMarked} label="Booking requests" value={data.pendingBookings} />
        <Card icon={Megaphone} label="Active campaigns" value={data.campaigns} />
        <Card icon={TrendingUp} label="Check-ins" value={data.checkins} />
      </div>
      {!hasData && <EmptyState title="No analytics yet" subtitle="As customers follow, save and book, your numbers will appear here." icon={BarChart3} />}
    </div>
  );
}

function Card({ icon: Icon, label, value, soon }) {
  return (
    <div className="p-3 rounded-2xl bg-card border border-border">
      <Icon className="w-4 h-4 text-primary mb-1" />
      <p className="font-display font-bold text-lg">{value}</p>
      <p className="text-[10px] text-muted-foreground">{label}{soon && ' · soon'}</p>
    </div>
  );
}
