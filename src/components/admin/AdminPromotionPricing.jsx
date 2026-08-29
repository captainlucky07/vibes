import { useEffect, useState } from 'react';
import { listPromotionProducts, createPromotionProduct, updatePromotionProduct } from '@/services/promotions';
import EmptyState from '@/components/EmptyState';
import { Loader2, Save, Plus, Megaphone } from 'lucide-react';

const input = "w-full px-3 py-2 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";
const TYPES = [
  { code: 'boost_event', name: 'Boost Event' },
  { code: 'featured_tonight', name: 'Featured Tonight' },
  { code: 'featured_venue', name: 'Featured Venue' },
  { code: 'local_spotlight', name: 'Local Spotlight' },
  { code: 'sponsored_offer', name: 'Sponsored Offer' },
  { code: 'push_promotion', name: 'Push Promotion' },
  { code: 'brand_campaign', name: 'Brand Campaign' },
];

export default function AdminPromotionPricing() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState({});
  const [adding, setAdding] = useState(false);
  const [newP, setNewP] = useState({ code: 'boost_event', name: '', price_zar: '', billing_period: 'per_campaign', limits: '' });

  const load = async () => {
    setLoading(true);
    try {
      const p = await listPromotionProducts({ sort: 'sort_order', limit: 50 });
      setProducts(p);
      const d = {};
      p.forEach(x => d[x.id] = { name: x.name, price_zar: x.price_zar, billing_period: x.billing_period, limits: x.limits || '', status: x.status, sort_order: x.sort_order || 0 });
      setDrafts(d);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const save = async (p) => {
    setSaving(s => ({ ...s, [p.id]: true }));
    try {
      const d = drafts[p.id];
      await updatePromotionProduct(p.id, {
        name: d.name, price_zar: Number(d.price_zar), billing_period: d.billing_period, limits: d.limits, status: d.status, sort_order: Number(d.sort_order),
      });
      await load();
    } finally { setSaving(s => ({ ...s, [p.id]: false })); }
  };
  const add = async () => {
    const t = TYPES.find(x => x.code === newP.code);
    await createPromotionProduct({
      code: newP.code, name: newP.name || t?.name || newP.code,
      price_zar: Number(newP.price_zar) || 0, billing_period: newP.billing_period, limits: newP.limits, status: 'active', sort_order: 0,
    });
    setAdding(false); setNewP({ code: 'boost_event', name: '', price_zar: '', billing_period: 'per_campaign', limits: '' });
    load();
  };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-muted-foreground">Configure affordable local advertising products. Prices are admin-controlled — businesses see them instantly.</p>
      {products.map(p => {
        const d = drafts[p.id]; if (!d) return null;
        return (
          <div key={p.id} className="p-4 rounded-2xl bg-card border border-border space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-display font-bold text-sm capitalize">{p.code}</span>
              <span className="text-[10px] text-muted-foreground">{p.billing_period}</span>
            </div>
            <input className={input} value={d.name} onChange={e => setDrafts(s => ({ ...s, [p.id]: { ...s[p.id], name: e.target.value } }))} />
            <div className="flex gap-2">
              <div className="relative flex-1"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">R</span><input type="number" className={input + ' pl-7'} value={d.price_zar} onChange={e => setDrafts(s => ({ ...s, [p.id]: { ...s[p.id], price_zar: e.target.value } }))} /></div>
              <select className={input + ' w-36'} value={d.billing_period} onChange={e => setDrafts(s => ({ ...s, [p.id]: { ...s[p.id], billing_period: e.target.value } }))}>
                <option value="per_campaign">Per campaign</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
              </select>
            </div>
            <input className={input} placeholder="Limits (e.g. max 3 days)" value={d.limits} onChange={e => setDrafts(s => ({ ...s, [p.id]: { ...s[p.id], limits: e.target.value } }))} />
            <select className={input} value={d.status} onChange={e => setDrafts(s => ({ ...s, [p.id]: { ...s[p.id], status: e.target.value } }))}><option value="active">Active</option><option value="archived">Archived</option></select>
            <button onClick={() => save(p)} disabled={saving[p.id]} className="w-full py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50">
              {saving[p.id] ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Save
            </button>
          </div>
        );
      })}
      {!products.length && <EmptyState title="No promotion products" subtitle="Add campaign types for businesses to buy." icon={Megaphone} />}
      {adding ? (
        <div className="p-4 rounded-2xl bg-card border border-border space-y-2">
          <select className={input} value={newP.code} onChange={e => setNewP({ ...newP, code: e.target.value })}>{TYPES.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
          <input className={input} placeholder="Display name" value={newP.name} onChange={e => setNewP({ ...newP, name: e.target.value })} />
          <div className="flex gap-2"><div className="relative flex-1"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">R</span><input type="number" className={input + ' pl-7'} value={newP.price_zar} onChange={e => setNewP({ ...newP, price_zar: e.target.value })} /></div>
            <select className={input + ' w-36'} value={newP.billing_period} onChange={e => setNewP({ ...newP, billing_period: e.target.value })}><option value="per_campaign">Per campaign</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select>
          </div>
          <input className={input} placeholder="Limits" value={newP.limits} onChange={e => setNewP({ ...newP, limits: e.target.value })} />
          <div className="flex gap-2"><button onClick={add} className="flex-1 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold">Add product</button><button onClick={() => setAdding(false)} className="px-4 rounded-xl bg-secondary/60 border border-border text-sm">Cancel</button></div>
        </div>
      ) : <button onClick={() => setAdding(true)} className="w-full py-2.5 rounded-xl bg-secondary/60 border border-border text-sm font-semibold flex items-center justify-center gap-1.5"><Plus className="w-4 h-4" />Add campaign type</button>}
    </div>
  );
}
