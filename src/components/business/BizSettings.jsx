import { useNavigate } from 'react-router-dom';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import StatusPill from '@/components/StatusPill';
import { Building2, ShieldCheck, CreditCard, Bell, Lock, UserCog, ArrowRight, ShieldAlert } from 'lucide-react';

export default function BizSettings({ venue, bizApp }) {
  const { user } = useCurrentUser();
  const nav = useNavigate();

  return (
    <div className="space-y-3">
      <div className="p-4 rounded-2xl bg-card border border-border">
        <p className="text-[11px] font-semibold text-muted-foreground mb-2 flex items-center gap-1.5"><Building2 className="w-3.5 h-3.5" />Business information</p>
        <p className="text-sm font-semibold">{venue.name}</p>
        <p className="text-[11px] text-muted-foreground capitalize">{venue.type} · {venue.city}</p>
        <div className="flex items-center justify-between mt-2"><span className="text-xs text-muted-foreground">Verification</span><StatusPill status={venue.verified ? 'verified' : (bizApp?.status || 'none')} /></div>
        <div className="flex items-center justify-between mt-1.5"><span className="text-xs text-muted-foreground">Business status</span><StatusPill status={user.status === 'suspended' ? 'suspended' : 'verified'} /></div>
      </div>

      <Row icon={UserCog} label="Account manager" sub={user.display_name || user.full_name || user.email} />
      <Row icon={CreditCard} label="Subscription" sub="Manage plan & billing" onClick={() => nav('/business')} />
      <Row icon={ShieldCheck} label="Verification" sub="Documents & status" onClick={() => nav('/verification')} />
      <Row icon={Lock} label="Security" sub="Password & account" onClick={() => nav('/settings')} />

      <div className="p-4 rounded-2xl bg-card border border-border">
        <p className="text-[11px] font-semibold text-muted-foreground mb-2 flex items-center gap-1.5"><Bell className="w-3.5 h-3.5" />Notifications</p>
        {['New booking requests', 'New staff requests', 'Event reminders', 'Campaign updates'].map(n => (
          <label key={n} className="flex items-center justify-between py-1.5 text-sm">
            <span>{n}</span>
            <input type="checkbox" defaultChecked className="accent-primary" />
          </label>
        ))}
        <p className="text-[10px] text-muted-foreground mt-1">Notification preferences are saved locally for now.</p>
      </div>

      <div className="p-3 rounded-2xl bg-destructive/10 border border-destructive/30">
        <p className="text-sm font-semibold text-destructive flex items-center gap-1.5"><ShieldAlert className="w-4 h-4" />Danger zone</p>
        <p className="text-[11px] text-muted-foreground mt-1">Pausing your business hides your venue from customers. Contact support to permanently close.</p>
        <button onClick={() => nav('/settings')} className="w-full mt-2 py-2.5 rounded-xl bg-destructive/15 text-destructive text-sm font-semibold">Manage account status</button>
      </div>
    </div>
  );
}

function Row({ icon: Icon, label, sub, onClick }) {
  return (
    <button onClick={onClick} className="w-full flex items-center gap-3 p-3 rounded-2xl bg-card border border-border text-left">
      <div className="w-9 h-9 rounded-xl bg-primary/15 flex items-center justify-center"><Icon className="w-4 h-4 text-primary" /></div>
      <div className="flex-1 min-w-0"><p className="text-sm font-semibold">{label}</p><p className="text-[10px] text-muted-foreground truncate">{sub}</p></div>
      <ArrowRight className="w-4 h-4 text-muted-foreground" />
    </button>
  );
}
