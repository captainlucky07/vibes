import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listFollows } from '@/services/follows';
import { listCheckIns } from '@/services/checkins';
import { listPosts } from '@/services/posts';
import { listRewardTransactions } from '@/services/rewards';
import { listVenues } from '@/services/venues';
import { listArtists } from '@/services/artists';
import { listEvents } from '@/services/events';
import { signOut } from '@/services/auth';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import { formatDistanceToNow } from 'date-fns';
import { Coins, MapPin, Heart, Calendar, Camera, BadgeCheck, Settings, Building2, Shield, Wallet, Star, Music2, Megaphone, Users, ShieldCheck, Sparkles } from 'lucide-react';
import EmptyState from '@/components/EmptyState';
import RoleSwitcher from '@/components/RoleSwitcher';
import { useActivatedRoles } from '@/hooks/useActivatedRoles';

const TABS = ['Overview', 'Following', 'Saved', 'Check-ins', 'Posts', 'Coins'];

export default function Profile() {
  const { user, refetch } = useCurrentUser();
  const nav = useNavigate();
  const { roles, isAdmin, isBusiness, isDj, isPromoter, isStaff } = useActivatedRoles();
  const [tab, setTab] = useState('Overview');
  const [follows, setFollows] = useState([]);
  const [checkins, setCheckins] = useState([]);
  const [posts, setPosts] = useState([]);
  const [coins, setCoins] = useState([]);
  const [venues, setVenues] = useState([]);
  const [artists, setArtists] = useState([]);
  const [events, setEvents] = useState([]);

  useEffect(() => {
    if (!user) return;
    (async () => {
      const [f, c, p, tx, v, a, e] = await Promise.all([
        listFollows({ where: { follower_id: user.id }, sort: '-created_date', limit: 200 }),
        listCheckIns({ where: { user_id: user.id }, sort: '-created_date', limit: 50 }),
        listPosts({ where: { user_id: user.id }, sort: '-created_date', limit: 50 }),
        listRewardTransactions({ where: { user_id: user.id }, sort: '-created_date', limit: 50 }),
        listVenues({ sort: '-created_date', limit: 100 }),
        listArtists({ sort: '-created_date', limit: 100 }),
        listEvents({ sort: '-start_time', limit: 100 }),
      ]);
      setFollows(f); setCheckins(c); setPosts(p); setCoins(tx); setVenues(v); setArtists(a); setEvents(e);
    })();
  }, [user?.id]);

  if (!user) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;

  const followedVenues = follows.filter(f => f.target_type === 'venue').map(f => venues.find(v => v.id === f.target_id)).filter(Boolean);
  const followedArtists = follows.filter(f => f.target_type === 'artist').map(f => artists.find(a => a.id === f.target_id)).filter(Boolean);
  const savedEvents = follows.filter(f => f.target_type === 'event').map(f => events.find(e => e.id === f.target_id)).filter(Boolean);

  return (
    <div className="pb-6 animate-fade-in">
      <div className="relative h-32 bg-gradient-to-br from-primary/30 via-magenta/20 to-transparent">
        <div className="absolute -bottom-8 left-4">
          <div className="w-20 h-20 rounded-2xl overflow-hidden border-4 border-background bg-secondary">
            {user.avatar_url ? <Image src={user.avatar_url} alt="" className="w-full h-full" fittingType="fill" /> : <div className="w-full h-full flex items-center justify-center text-2xl font-bold">{(user.display_name || user.full_name || user.email || 'U')[0]}</div>}
          </div>
        </div>
        <div className="absolute top-3 right-3 flex gap-2">
          <button onClick={() => nav('/settings')} className="p-2 rounded-full bg-black/40 backdrop-blur"><Settings className="w-4 h-4" /></button>
        </div>
      </div>

      <div className="px-4 mt-10">
        <div className="flex items-center gap-1.5">
          <h1 className="font-display font-extrabold text-xl">{user.display_name || user.full_name || user.email}</h1>
          {user.is_verified && <BadgeCheck className="w-4 h-4 text-primary" />}
        </div>
        <p className="text-sm text-muted-foreground">{user.bio || 'No bio yet'}</p>
        <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{user.city || 'No city'}</span>
          <span className="flex items-center gap-1"><Heart className="w-3 h-3" />{follows.length} following</span>
          <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{checkins.length} check-ins</span>
        </div>

        <div className="mt-3 p-3 rounded-2xl bg-gradient-to-r from-gold/15 to-transparent border border-gold/30 flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-gold/20 flex items-center justify-center"><Coins className="w-5 h-5 text-gold" /></div>
          <div className="flex-1">
            <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Vibe Coins</p>
            <p className="font-display font-bold text-lg text-gold">{user.coin_balance || 0}</p>
          </div>
          <span className="text-[10px] text-muted-foreground">Non-cash rewards</span>
        </div>

        <div className="grid grid-cols-2 gap-2 mt-4">
          {isBusiness && <RoleBtn icon={Building2} label="Business" onClick={() => nav('/business')} />}
          {isDj && <RoleBtn icon={Music2} label="Artist" onClick={() => nav('/artist/dashboard')} />}
          {isPromoter && <RoleBtn icon={Megaphone} label="Promoter" onClick={() => nav('/promoter/dashboard')} />}
          {isStaff && <RoleBtn icon={Users} label="Staff" onClick={() => nav('/staff/dashboard')} />}
          <RoleBtn icon={Sparkles} label="Community" onClick={() => nav('/community')} />
          <RoleBtn icon={ShieldCheck} label="Verification" onClick={() => nav('/verification')} />
          {isAdmin && <RoleBtn icon={Shield} label="Admin" onClick={() => nav('/admin')} />}
          <RoleBtn icon={Settings} label="Settings" onClick={() => nav('/settings')} />
        </div>
        {roles.length > 1 && <div className="mt-3"><RoleSwitcher roles={roles} /></div>}
        <button onClick={async () => { await signOut(); window.location.href = '/login'; }} className="w-full mt-2 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm font-semibold">Log out</button>
      </div>

      <div className="flex gap-1 px-4 mt-5 border-b border-border overflow-x-auto no-scrollbar">
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)} className={`shrink-0 px-3 py-2 text-sm font-medium border-b-2 transition-colors ${tab === t ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground'}`}>{t}</button>
        ))}
      </div>

      <div className="px-4 mt-4">
        {tab === 'Overview' && (
          <div className="grid grid-cols-3 gap-3">
            <Stat icon={Coins} label="Coins" value={user.coin_balance || 0} />
            <Stat icon={Calendar} label="Check-ins" value={checkins.length} />
            <Stat icon={Camera} label="Posts" value={posts.length} />
            <Stat icon={Heart} label="Following" value={follows.length} />
            <Stat icon={Star} label="Saved" value={savedEvents.length} />
            <Stat icon={Wallet} label="Spent" value={0} />
          </div>
        )}
        {tab === 'Following' && (
          <div className="space-y-2">
            {followedVenues.map(v => <MiniRow key={v.id} img={v.logo_url || v.cover_url} title={v.name} sub={`${v.type} · ${v.city}`} onClick={() => nav(`/venue/${v.id}`)} />)}
            {followedArtists.map(a => <MiniRow key={a.id} img={a.photo_url} title={a.stage_name} sub={a.genres?.join(', ')} onClick={() => nav(`/artist/${a.id}`)} />)}
            {!followedVenues.length && !followedArtists.length && <EmptyState title="Not following anyone yet" subtitle="Follow venues and DJs to see them here." />}
          </div>
        )}
        {tab === 'Saved' && (
          <div className="space-y-2">
            {savedEvents.length ? savedEvents.map(e => <MiniRow key={e.id} img={e.flyer_url} title={e.title} sub={`${e.venue_name}`} onClick={() => nav(`/event/${e.id}`)} />) : <EmptyState title="No saved events" subtitle="Save events to plan your nights." />}
          </div>
        )}
        {tab === 'Check-ins' && (
          <div className="space-y-2">
            {checkins.length ? checkins.map(c => (
              <div key={c.id} className="flex items-center gap-3 p-3 rounded-xl bg-card border border-border">
                <MapPin className="w-4 h-4 text-primary" />
                <div className="flex-1"><p className="text-sm font-semibold">{c.venue_name}</p><p className="text-[10px] text-muted-foreground">{formatDistanceToNow(new Date(c.created_date), { addSuffix: true })}{c.coins_awarded ? ` · +${c.coins_awarded} coins` : ''}</p></div>
                {c.verified && <BadgeCheck className="w-4 h-4 text-emerald-400" />}
              </div>
            )) : <EmptyState title="No check-ins yet" subtitle="Check in at a venue to earn coins." />}
          </div>
        )}
        {tab === 'Posts' && (
          <div className="grid grid-cols-3 gap-1.5">
            {posts.length ? posts.map(p => <div key={p.id} className="aspect-square rounded-xl overflow-hidden bg-secondary">{p.media_url && <Image src={p.media_url} alt="" className="w-full h-full" fittingType="fill" />}</div>) : <EmptyState title="No posts yet" subtitle="Share your night from Activity." />}
          </div>
        )}
        {tab === 'Coins' && (
          <div className="space-y-2">
            {coins.length ? coins.map(t => (
              <div key={t.id} className="flex items-center justify-between p-3 rounded-xl bg-card border border-border">
                <div><p className="text-sm font-semibold">{t.reason}</p><p className="text-[10px] text-muted-foreground">{formatDistanceToNow(new Date(t.created_date), { addSuffix: true })}</p></div>
                <span className={`font-bold ${t.delta > 0 ? 'text-gold' : 'text-destructive'}`}>{t.delta > 0 ? '+' : ''}{t.delta}</span>
              </div>
            )) : <EmptyState title="No coin activity yet" subtitle="Earn coins by checking in." />}
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, value }) {
  return (
    <div className="p-3 rounded-2xl bg-card border border-border text-center">
      <Icon className="w-4 h-4 mx-auto text-primary mb-1" />
      <p className="font-display font-bold text-lg">{value}</p>
      <p className="text-[10px] text-muted-foreground">{label}</p>
    </div>
  );
}

function MiniRow({ img, title, sub, onClick }) {
  return (
    <button onClick={onClick} className="w-full flex items-center gap-3 p-2 rounded-xl bg-card border border-border hover:border-primary/40 transition-colors text-left">
      <div className="w-10 h-10 rounded-lg overflow-hidden bg-secondary shrink-0">{img && <Image src={img} alt="" className="w-full h-full" fittingType="fill" />}</div>
      <div className="flex-1 min-w-0"><p className="text-sm font-semibold truncate">{title}</p><p className="text-[10px] text-muted-foreground truncate">{sub}</p></div>
    </button>
  );
}

function RoleBtn({ icon: Icon, label, onClick }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-1.5 py-3 rounded-xl bg-secondary/60 border border-border text-xs font-semibold">
      <Icon className="w-4 h-4 text-primary" />{label}
    </button>
  );
}
