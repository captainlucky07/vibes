import { useEffect, useState } from 'react';
import { listBusinessApplications, updateBusinessApplication } from '@/services/businesses';
import { updateVenue } from '@/services/venues';
import { listVerificationDocuments, viewVerificationDoc } from '@/services/verification';
import { Image } from '@/components/ui/image';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { Building2, Eye, Check, X, MessageSquare, Ban, Loader2 } from 'lucide-react';

export default function AdminBusinessApps() {
  const [apps, setApps] = useState([]);
  const [docs, setDocs] = useState({});
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState({});
  const [busy, setBusy] = useState({});

  const load = async () => {
    setLoading(true);
    try {
      const [a, allDocs] = await Promise.all([
        listBusinessApplications({ sort: '-created_date', limit: 200 }),
        listVerificationDocuments({ where: { applicant_type: 'business' }, sort: '-created_date', limit: 200 }),
      ]);
      setApps(a);
      const map = {};
      allDocs.forEach(d => { (map[d.application_id] = map[d.application_id] || []).push(d); });
      setDocs(map);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const act = async (app, status) => {
    setBusy(b => ({ ...b, [app.id]: true }));
    try {
      await updateBusinessApplication(app.id, { status, admin_feedback: feedback[app.id] || '', reviewed_at: new Date().toISOString(), reviewed_by: 'admin' });
      if (status === 'approved' && app.venue_id) await updateVenue(app.venue_id, { verified: true, verification_type: 'official_business' });
      await load();
    } finally { setBusy(b => ({ ...b, [app.id]: false })); }
  };

  const viewDoc = async (docId) => {
    const { signed_url } = await viewVerificationDoc(docId);
    if (signed_url) window.open(signed_url, '_blank');
  };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-3">
      {apps.length ? apps.map(app => (
        <div key={app.id} className="p-4 rounded-2xl bg-card border border-border">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg overflow-hidden bg-secondary shrink-0">{app.logo_url && <Image src={app.logo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold truncate">{app.business_name}</p>
              <p className="text-[10px] text-muted-foreground truncate">{app.business_type} · {app.city} · {app.owner_email}</p>
            </div>
            <StatusPill status={app.status} />
          </div>
          {(docs[app.id] || []).length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(docs[app.id] || []).map(d => (
                <button key={d.id} onClick={() => viewDoc(d.id)} className="text-[10px] flex items-center gap-1 px-2 py-1 rounded-full bg-secondary/60 border border-border">
                  <Eye className="w-3 h-3" /> {d.document_label || d.document_type}
                </button>
              ))}
            </div>
          )}
          {app.admin_feedback && <p className="text-[10px] text-muted-foreground mt-2 flex items-start gap-1"><MessageSquare className="w-3 h-3 mt-0.5 shrink-0" />{app.admin_feedback}</p>}
          {!['approved', 'rejected', 'suspended'].includes(app.status) && (
            <>
              <input className="w-full mt-2 px-2.5 py-2 rounded-lg bg-secondary/60 border border-border text-xs" placeholder="Feedback (optional)" value={feedback[app.id] || ''} onChange={e => setFeedback(f => ({ ...f, [app.id]: e.target.value }))} />
              <div className="flex gap-1.5 mt-2">
                <button onClick={() => act(app, 'approved')} disabled={busy[app.id]} className="flex-1 py-2 rounded-lg bg-emerald-400/15 text-emerald-400 text-xs font-semibold flex items-center justify-center gap-1"><Check className="w-3 h-3" />Approve</button>
                <button onClick={() => act(app, 'more_info')} disabled={busy[app.id]} className="flex-1 py-2 rounded-lg bg-gold/15 text-gold text-xs font-semibold">More info</button>
                <button onClick={() => act(app, 'rejected')} disabled={busy[app.id]} className="flex-1 py-2 rounded-lg bg-destructive/15 text-destructive text-xs font-semibold flex items-center justify-center gap-1"><X className="w-3 h-3" />Reject</button>
                <button onClick={() => act(app, 'suspended')} disabled={busy[app.id]} className="py-2 px-2 rounded-lg bg-secondary/60 text-xs"><Ban className="w-3 h-3" /></button>
              </div>
            </>
          )}
        </div>
      )) : <EmptyState title="No business applications" icon={Building2} />}
    </div>
  );
}
