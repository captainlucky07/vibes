import { useEffect, useState } from 'react';
import {
  listSubscriptionPlans, listBusinessSubscriptions,
  createBusinessSubscription, updateBusinessSubscription,
} from '@/services/subscriptions';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import StatusPill from '@/components/StatusPill';
import { useToast } from '@/components/ui/use-toast';
import { CreditCard, Check, Loader2, Sparkles } from 'lucide-react';

export default function BizSubscription({ venue }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const [plans, setPlans] = useState([]);
  const [sub, setSub] = useState(null);
  const [loading, setLoading] = useState(true);
  const [requesting, setRequesting] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const [p, s] = await Promise.all([
        listSubscriptionPlans({ sort: 'sort_order', limit: 50 }),
        listBusinessSubscriptions({ where: { business_user_id: user.id }, sort: '-created_date', limit: 5 }),
      ]);
      setPlans(p); setSub(s[0] || null);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [user.id]);

  const requestChange = async (plan) => {
    setRequesting(plan.id);
    try {
      if (sub) await updateBusinessSubscription(sub.id, { plan_id: plan.id, plan_code: plan.code, plan_name: plan.name, status: 'requested', requested_at: new Date().toISOString() });
      else await createBusinessSubscription({ business_user_id: user.id, plan_id: plan.id, plan_code: plan.code, plan_name: plan.name, status: 'requested', requested_at: new Date().toISOString() });
      toast({ title: `Request sent: ${plan.name}`, description: 'No payment taken yet — our team will activate it.' });
      await load();
    } finally { setRequesting(null); }
  };

  if (loading) return <p className="text-sm text-muted-foreground">Loading plans…</p>;

  return (
    <div className="space-y-3">
      <div className="p-4 rounded-2xl bg-card border border-border">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Current plan</p>
            <p className="font-display font-bold text-lg">{sub?.plan_name || 'Free'}</p>
          </div>
          <StatusPill status={sub?.status === 'active' ? 'verified' : sub?.status === 'requested' ? 'pending' : sub?.status || 'none'} />
        </div>
        {sub?.renews_at && <p className="text-[11px] text-muted-foreground mt-2">Renews {new Date(sub.renews_at).toLocaleDateString()}</p>}
        {sub?.status === 'requested' && <p className="text-[11px] text-muted-foreground mt-2">Request received. Payment processing isn't connected yet — our team will activate your plan.</p>}
      </div>

      <p className="text-[11px] text-muted-foreground">Compare plans. Upgrade or downgrade anytime — prices are set by admin and may change.</p>

      {plans.map(plan => {
        const current = sub?.plan_code === plan.code;
        return (
          <div key={plan.id} className={`p-4 rounded-2xl bg-card border ${current ? 'border-primary' : 'border-border'}`}>
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-base flex items-center gap-1.5">{plan.name}{plan.code === 'premium' && <Sparkles className="w-3.5 h-3.5 text-gold" />}</h2>
              {current && <span className="text-[10px] text-primary font-semibold">Current</span>}
            </div>
            <p className="text-2xl font-display font-extrabold mt-1">R{plan.price_zar}<span className="text-xs text-muted-foreground font-normal">/{plan.billing_period === 'yearly' ? 'yr' : 'mo'}</span></p>
            <p className="text-[11px] text-muted-foreground mt-1">{plan.description}</p>
            <div className="mt-3 space-y-1.5">
              {(plan.features || []).map((f, i) => <p key={i} className="text-xs flex items-start gap-1.5"><Check className="w-3 h-3 text-emerald-400 mt-0.5 shrink-0" />{f}</p>)}
            </div>
            <div className="flex items-center gap-2 mt-2 text-[10px] text-muted-foreground">
              <span>Up to {plan.max_events || 0} events</span><span>·</span><span>{plan.featured_slots || 0} featured slots</span>
              {plan.analytics_access && <><span>·</span><span>Analytics</span></>}
            </div>
            {!current && (
              <button onClick={() => requestChange(plan)} disabled={requesting === plan.id} className="w-full mt-3 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50">
                {requesting === plan.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}{sub ? 'Switch to' : 'Choose'} {plan.name}
              </button>
            )}
          </div>
        );
      })}

      <div className="p-3 rounded-2xl bg-card border border-border">
        <p className="text-[11px] font-semibold text-muted-foreground mb-1.5">Billing history</p>
        {(sub?.billing_history || []).length ? (sub.billing_history).map((b, i) => (
          <div key={i} className="flex items-center justify-between text-xs py-1"><span>{b.date} · {b.description}</span><span>R{b.amount}</span></div>
        )) : <p className="text-[11px] text-muted-foreground">No billing history yet. Real payments launch soon.</p>}
      </div>
      <p className="text-[10px] text-muted-foreground flex items-center gap-1"><CreditCard className="w-3 h-3" />No payment processing connected yet. Plan requests are reviewed by our team.</p>
    </div>
  );
}
