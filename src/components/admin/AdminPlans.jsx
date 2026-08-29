import { useEffect, useState } from 'react';
import { listSubscriptionPlans, updateSubscriptionPlan } from '@/services/subscriptions';
import { Loader2, Save } from 'lucide-react';

const input = "w-full px-3 py-2 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";

export default function AdminPlans() {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState({});
  const [drafts, setDrafts] = useState({});

  const load = async () => {
    setLoading(true);
    try {
      const p = await listSubscriptionPlans({ sort: 'sort_order', limit: 50 });
      setPlans(p);
      const d = {};
      p.forEach(pl => d[pl.id] = { price_zar: pl.price_zar, name: pl.name, features: (pl.features || []).join('\n'), status: pl.status, max_events: pl.max_events || 0, featured_slots: pl.featured_slots || 0, analytics_access: !!pl.analytics_access, priority_support: !!pl.priority_support });
      setDrafts(d);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const save = async (plan) => {
    setSaving(s => ({ ...s, [plan.id]: true }));
    try {
      const d = drafts[plan.id];
      await updateSubscriptionPlan(plan.id, {
        price_zar: Number(d.price_zar), name: d.name, status: d.status,
        features: d.features.split('\n').map(f => f.trim()).filter(Boolean),
        max_events: Number(d.max_events) || 0, featured_slots: Number(d.featured_slots) || 0,
        analytics_access: !!d.analytics_access, priority_support: !!d.priority_support,
      });
      await load();
    } finally { setSaving(s => ({ ...s, [plan.id]: false })); }
  };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-muted-foreground">Prices are admin-controlled. Change them here — businesses see the updated plans instantly. No payment processing is connected yet.</p>
      {plans.map(plan => {
        const d = drafts[plan.id];
        if (!d) return null;
        return (
          <div key={plan.id} className="p-4 rounded-2xl bg-card border border-border space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-display font-bold text-sm capitalize">{plan.code}</span>
              <span className="text-[10px] text-muted-foreground">{plan.billing_period}</span>
            </div>
            <input className={input} value={d.name} onChange={e => setDrafts(s => ({ ...s, [plan.id]: { ...s[plan.id], name: e.target.value } }))} />
            <div className="flex gap-2">
              <div className="relative flex-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">R</span>
                <input type="number" className={input + ' pl-7'} value={d.price_zar} onChange={e => setDrafts(s => ({ ...s, [plan.id]: { ...s[plan.id], price_zar: e.target.value } }))} />
              </div>
              <select className={input + ' w-32'} value={d.status} onChange={e => setDrafts(s => ({ ...s, [plan.id]: { ...s[plan.id], status: e.target.value } }))}>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </div>
            <textarea rows={4} className={input} placeholder="One feature per line" value={d.features} onChange={e => setDrafts(s => ({ ...s, [plan.id]: { ...s[plan.id], features: e.target.value } }))} />
            <div className="grid grid-cols-2 gap-2">
              <F l="Max events"><input type="number" className={input} value={d.max_events} onChange={e => setDrafts(s => ({ ...s, [plan.id]: { ...s[plan.id], max_events: e.target.value } }))} /></F>
              <F l="Featured slots"><input type="number" className={input} value={d.featured_slots} onChange={e => setDrafts(s => ({ ...s, [plan.id]: { ...s[plan.id], featured_slots: e.target.value } }))} /></F>
            </div>
            <div className="flex gap-3">
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={d.analytics_access} onChange={e => setDrafts(s => ({ ...s, [plan.id]: { ...s[plan.id], analytics_access: e.target.checked } }))} className="accent-primary" />Analytics</label>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={d.priority_support} onChange={e => setDrafts(s => ({ ...s, [plan.id]: { ...s[plan.id], priority_support: e.target.checked } }))} className="accent-primary" />Priority support</label>
            </div>
            <button onClick={() => save(plan)} disabled={saving[plan.id]} className="w-full py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50">
              {saving[plan.id] ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}Save plan
            </button>
          </div>
        );
      })}
    </div>
  );
}

function F({ l, children }) { return <div className="space-y-1.5"><label className="text-xs font-semibold text-muted-foreground">{l}</label>{children}</div>; }
