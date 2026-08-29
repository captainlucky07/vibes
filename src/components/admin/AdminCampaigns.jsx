import { useEffect, useState } from 'react';
import { listCampaigns, updateCampaign } from '@/services/promotions';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { Loader2, Megaphone, Check, X, Pause, Play, CheckCircle2 } from 'lucide-react';

const input = "w-full px-3 py-2 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";

export default function AdminCampaigns() {
  const [campaigns, setCampaigns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState({});
  const [feedback, setFeedback] = useState({});

  const load = async () => {
    setLoading(true);
    try {
      const c = await listCampaigns({ sort: '-created_date', limit: 200 });
      setCampaigns(c);
      const f = {}; c.forEach(x => f[x.id] = x.admin_feedback || '');
      setFeedback(f);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const act = async (c, status) => {
    setBusy(b => ({ ...b, [c.id]: true }));
    try { await updateCampaign(c.id, { status, admin_feedback: feedback[c.id] || '' }); await load(); }
    finally { setBusy(b => ({ ...b, [c.id]: false })); }
  };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-muted-foreground">Review and approve promotion campaigns. No real ad payments are processed yet — approval sets the campaign to active.</p>
      {campaigns.length ? campaigns.map(c => (
        <div key={c.id} className="p-4 rounded-2xl bg-card border border-border space-y-2">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">{c.product_name || c.campaign_type}</p>
              <p className="text-[10px] text-muted-foreground">{c.venue_name || 'No venue'} · R{c.budget || c.price_zar || 0}</p>
            </div>
            <StatusPill status={c.status === 'active' ? 'verified' : c.status === 'pending_payment' ? 'pending' : c.status === 'rejected' ? 'rejected' : c.status === 'paused' ? 'none' : c.status === 'completed' ? 'verified' : 'none'} />
          </div>
          <input className={input} placeholder="Admin notes (visible to business)" value={feedback[c.id] || ''} onChange={e => setFeedback(s => ({ ...s, [c.id]: e.target.value }))} />
          <div className="flex flex-wrap gap-1.5">
            <Btn icon={Check} label="Approve" onClick={() => act(c, 'active')} disabled={busy[c.id]} />
            <Btn icon={X} label="Reject" danger onClick={() => act(c, 'rejected')} disabled={busy[c.id]} />
            <Btn icon={Pause} label="Pause" onClick={() => act(c, 'paused')} disabled={busy[c.id]} />
            <Btn icon={Play} label="Resume" onClick={() => act(c, 'active')} disabled={busy[c.id]} />
            <Btn icon={CheckCircle2} label="Complete" onClick={() => act(c, 'completed')} disabled={busy[c.id]} />
          </div>
        </div>
      )) : <EmptyState title="No campaigns yet" icon={Megaphone} />}
    </div>
  );
}

function Btn({ icon: Icon, label, onClick, danger, disabled }) {
  return <button onClick={onClick} disabled={disabled} className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-semibold disabled:opacity-50 ${danger ? 'bg-destructive/15 text-destructive' : 'bg-emerald-400/15 text-emerald-400'}`}><Icon className="w-3 h-3" />{label}</button>;
}
