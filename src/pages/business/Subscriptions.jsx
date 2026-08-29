import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  listSubscriptionPlans, listBusinessSubscriptions,
  createBusinessSubscription, updateBusinessSubscription,
} from '@/services/subscriptions';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import StatusPill from '@/components/StatusPill';
import { CreditCard, ArrowLeft, Check, Loader2, Sparkles } from 'lucide-react';

export default function Subscriptions() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  const [plans, setPlans] = useState([]);
  const [sub, setSub] = useState(null);
  const [loading, setLoading] = useState(true);
  const [requesting, setRequesting] = useState(null);

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [p, s] = await Promise.all([
        listSubscriptionPlans({ sort: 'sort_order', limit: 50 }),
        listBusinessSubscriptions({ where: { business_user_id: user.id }, sort: '-created_date', limit: 5 }),
      ]);
      setPlans(p); setSub(s[0] || null);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [user?.id]);

  if (!user) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;

  const requestUpgrade = async (plan) => {
    setRequesting(plan.id);
    try {
      if (sub) await updateBusinessSubscription(sub.id, { plan_id: plan.id, plan_code: plan.code, plan_name: plan.name, status: 'requested', requested_at: new Date().toISOString() });
      else await createBusinessSubscription({ business_user_id: user.id, plan_id: plan.id, plan_code: plan.code, plan_name: plan.name, status: 'requested', requested_at: new Date().toISOString() });
      await load();
    } finally { setRequesting(null); }
  };

  return (
    <div className="pb-10 px-4 pt-4 animate-fade-in">
      <div className="flex items-center gap-3 mb-5">
        <button onClick={() => nav('/business')} className="p-2 rounded-full bg-secondary/60"><ArrowLeft className="w-4 h-4" /></button>
        <h1 className="font-display font-extrabold text-xl">Plans</h1>
      </div>

      {sub && (
        <div className="p-4 rounded-2xl bg-card border border-border mb-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Current plan</p>
              <p className="font-display font-bold text-lg">{sub.plan_name}</p>
            </div>
            <StatusPill status={sub.status === 'active' ? 'approved' : sub.status === 'requested' ? 'pending' : sub.status} />
          </div>
          {sub.status === 'requested' && <p className="text-[11px] text-muted-foreground mt-2">Upgrade request received. Payment processing isn't connected yet — our team will activate your plan.</p>}
        </div>
      )}

      {loading ? <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div> : (
        <div className="space-y-3">
          {plans.map(plan => {
            const current = sub?.plan_code === plan.code;
            return (
              <div key={plan.id} className={`p-4 rounded-2xl bg-card border ${current ? 'border-primary' : 'border-border'}`}>
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-display font-bold text-base flex items-center gap-1.5">{plan.name}{plan.code === 'premium' && <Sparkles className="w-3.5 h-3.5 text-gold" />}</h2>
                    <p className="text-2xl font-display font-extrabold mt-1">R{plan.price_zar}<span className="text-xs text-muted-foreground font-normal">/mo</span></p>
                  </div>
                  {current && <span className="text-[10px] text-primary font-semibold">Current</span>}
                </div>
                <p className="text-[11px] text-muted-foreground mt-1">{plan.description}</p>
                <div className="mt-3 space-y-1.5">
                  {(plan.features || []).map((f, i) => <p key={i} className="text-xs flex items-start gap-1.5"><Check className="w-3 h-3 text-emerald-400 mt-0.5 shrink-0" />{f}</p>)}
                </div>
                {!current && (
                  <button onClick={() => requestUpgrade(plan)} disabled={requesting === plan.id} className="w-full mt-3 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50">
                    {requesting === plan.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}Upgrade to {plan.name}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="text-[10px] text-muted-foreground mt-4 flex items-center gap-1"><CreditCard className="w-3 h-3" />No payment processing connected yet. Plan requests are reviewed by our team.</p>
    </div>
  );
}
