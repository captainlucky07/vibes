import { useEffect, useState } from 'react';
import { listCampaigns, createCampaign, listPromotionProducts } from '@/services/promotions';
import { listEvents } from '@/services/events';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { useToast } from '@/components/ui/use-toast';
import { Plus, X, Loader2, Megaphone, Target } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";
const TYPES = [
  { code: 'boost_event', name: 'Boost Event' },
  { code: 'featured_tonight', name: 'Featured Tonight' },
  { code: 'featured_venue', name: 'Featured Venue' },
  { code: 'local_spotlight', name: 'Local Spotlight' },
  { code: 'sponsored_offer', name: 'Sponsored Offer' },
  { code: 'push_promotion', name: 'Push Promotion' },
  { code: 'brand_campaign', name: 'Brand Campaign' },
];
const OBJECTIVES = [
  { code: 'views', name: 'More views' },
  { code: 'event_interest', name: 'More event interest' },
  { code: 'profile_visits', name: 'More profile visits' },
  { code: 'bookings', name: 'More bookings' },
];

export default function BizPromotions({ venue }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const [campaigns, setCampaigns] = useState([]);
  const [products, setProducts] = useState([]);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ campaign_type: 'boost_event', objective: 'views', event_id: '', budget: '', start_date: '', end_date: '', target_location: venue.city || '', target_audience: '', age_target: '', product_code: '' });

  const load = async () => {
    setLoading(true);
    try {
      const [c, p, e] = await Promise.all([
        listCampaigns({ where: { business_user_id: user.id }, sort: '-created_date', limit: 50 }),
        listPromotionProducts({ where: { status: 'active' }, sort: 'sort_order', limit: 50 }),
        listEvents({ where: { venue_id: venue.id }, sort: '-start_time', limit: 30 }),
      ]);
      setCampaigns(c); setProducts(p); setEvents(e);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [venue.id]);

  const create = async () => {
    const product = products.find(p => p.code === form.campaign_type) || TYPES.find(t => t.code === form.campaign_type);
    await createCampaign({
      business_user_id: user.id, venue_id: venue.id, venue_name: venue.name,
      event_id: form.event_id || undefined, event_name: events.find(x => x.id === form.event_id)?.title,
      campaign_type: form.campaign_type, objective: form.objective,
      budget: form.budget === '' ? 0 : Number(form.budget),
      start_date: form.start_date || undefined, end_date: form.end_date || undefined,
      target_location: form.target_location, target_audience: form.target_audience, age_target: form.age_target,
      product_code: product?.code, product_name: product?.name, price_zar: product?.price_zar || 0,
      status: 'pending_payment',
    });
    setCreating(false);
    setForm({ campaign_type: 'boost_event', objective: 'views', event_id: '', budget: '', start_date: '', end_date: '', target_location: venue.city || '', target_audience: '', age_target: '', product_code: '' });
    toast({ title: 'Campaign created', description: 'Pending payment — real ad payments launch soon.' });
    load();
  };

  const typeLabel = (code) => TYPES.find(t => t.code === code)?.name || code;

  if (loading) return <p className="text-sm text-muted-foreground">Loading promotions…</p>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-display font-bold text-sm">Promotions</h2>
        <button onClick={() => setCreating(true)} className="text-xs flex items-center gap-1 text-primary font-semibold"><Plus className="w-3.5 h-3.5" />Boost</button>
      </div>
      <p className="text-[11px] text-muted-foreground">Affordable local campaigns to reach more customers. No payment processing yet — campaigns are saved as pending until payments go live.</p>

      {products.length > 0 && (
        <div className="p-3 rounded-2xl bg-card border border-border">
          <p className="text-[11px] font-semibold text-muted-foreground mb-2">Available campaign types</p>
          <div className="space-y-1.5">
            {products.map(p => (
              <div key={p.id} className="flex items-center justify-between text-xs">
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground">R{p.price_zar} {p.billing_period === 'per_campaign' ? '/ campaign' : `/${p.billing_period}`}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {campaigns.length ? campaigns.map(c => (
        <div key={c.id} className="p-3 rounded-2xl bg-card border border-border">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">{typeLabel(c.campaign_type)}</p>
              <p className="text-[10px] text-muted-foreground flex items-center gap-1"><Target className="w-3 h-3" />{OBJECTIVES.find(o => o.code === c.objective)?.name} · R{c.budget || c.price_zar || 0}</p>
              {c.event_name && <p className="text-[10px] text-muted-foreground">{c.event_name}</p>}
            </div>
            <StatusPill status={c.status === 'active' ? 'verified' : c.status === 'pending_payment' ? 'pending' : c.status === 'rejected' ? 'rejected' : c.status === 'paused' ? 'none' : c.status === 'completed' ? 'verified' : 'none'} />
          </div>
          {c.admin_feedback && <p className="text-[10px] text-muted-foreground mt-2 p-2 rounded-lg bg-secondary/60">{c.admin_feedback}</p>}
        </div>
      )) : <EmptyState title="No campaigns yet" subtitle="Boost an event or your venue to reach more people." icon={Megaphone} />}

      {creating && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end" onClick={() => setCreating(false)}>
          <div className="w-full bg-card border-t border-border rounded-t-3xl p-5 animate-slide-up max-w-2xl mx-auto max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4"><h2 className="font-display font-bold text-lg">New campaign</h2><button onClick={() => setCreating(false)} className="p-1.5 rounded-full bg-secondary"><X className="w-4 h-4" /></button></div>
            <div className="space-y-3">
              <F l="Campaign type"><select className={input} value={form.campaign_type} onChange={e => setForm({ ...form, campaign_type: e.target.value })}>{(products.length ? products : TYPES).map(t => <option key={t.code} value={t.code}>{t.name}</option>)}</select></F>
              <F l="Objective"><select className={input} value={form.objective} onChange={e => setForm({ ...form, objective: e.target.value })}>{OBJECTIVES.map(o => <option key={o.code} value={o.code}>{o.name}</option>)}</select></F>
              <F l="Event (optional)"><select className={input} value={form.event_id} onChange={e => setForm({ ...form, event_id: e.target.value })}><option value="">No event</option>{events.map(ev => <option key={ev.id} value={ev.id}>{ev.title}</option>)}</select></F>
              <F l="Budget (R)"><input type="number" className={input} value={form.budget} onChange={e => setForm({ ...form, budget: e.target.value })} /></F>
              <div className="grid grid-cols-2 gap-3">
                <F l="Start date"><input type="date" className={input} value={form.start_date} onChange={e => setForm({ ...form, start_date: e.target.value })} /></F>
                <F l="End date"><input type="date" className={input} value={form.end_date} onChange={e => setForm({ ...form, end_date: e.target.value })} /></F>
              </div>
              <F l="Target location"><input className={input} value={form.target_location} onChange={e => setForm({ ...form, target_location: e.target.value })} /></F>
              <F l="Target audience"><input className={input} placeholder="e.g. Amapiano lovers, students" value={form.target_audience} onChange={e => setForm({ ...form, target_audience: e.target.value })} /></F>
              <F l="Age targeting"><input className={input} placeholder="e.g. 21-35" value={form.age_target} onChange={e => setForm({ ...form, age_target: e.target.value })} /></F>
              <button onClick={create} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 opacity-0" />Create campaign</button>
              <p className="text-[10px] text-muted-foreground text-center">You won't be charged now. Payment integration launches later.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function F({ l, children }) { return <div className="space-y-1.5"><label className="text-xs font-semibold text-muted-foreground">{l}</label>{children}</div>; }
