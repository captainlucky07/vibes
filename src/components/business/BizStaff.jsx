import { useEffect, useState } from 'react';
import { listStaffProfiles, updateStaffProfile, respondStaffAssociation } from '@/services/artists';
import { Image } from '@/components/ui/image';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { useToast } from '@/components/ui/use-toast';
import { Users, UserMinus } from 'lucide-react';

export default function BizStaff({ venue }) {
  const { toast } = useToast();
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState({});

  const load = async () => {
    setLoading(true);
    try {
      setStaff(await listStaffProfiles({ where: { venue_id: venue.id }, sort: '-created_date', limit: 100 }));
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [venue.id]);

  const respond = async (id, action) => {
    setBusy(b => ({ ...b, [id]: true }));
    try { await respondStaffAssociation({ staffProfileId: id, action }); await load(); }
    catch (e) { toast({ title: 'Action failed', description: e?.message, variant: 'destructive' }); }
    finally { setBusy(b => ({ ...b, [id]: false })); }
  };
  const remove = async (s) => {
    setBusy(b => ({ ...b, [s.id]: true }));
    try { await updateStaffProfile(s.id, { venue_id: '', venue_name: '', association_status: 'none' }); await load(); }
    finally { setBusy(b => ({ ...b, [s.id]: false })); }
  };

  if (loading) return <p className="text-sm text-muted-foreground">Loading staff…</p>;

  const pending = staff.filter(s => s.association_status === 'pending');
  const approved = staff.filter(s => s.association_status === 'approved');

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-muted-foreground">Staff must request association with your venue first. You approve or decline — no one can claim they work here without your approval.</p>

      <div>
        <h2 className="font-display font-bold text-sm mb-2 flex items-center gap-1.5"><Users className="w-4 h-4" />Staff requests ({pending.length})</h2>
        {pending.length ? pending.map(s => (
          <div key={s.id} className="flex items-center gap-2 p-3 rounded-xl bg-card border border-border mb-2">
            <div className="w-9 h-9 rounded-full overflow-hidden bg-secondary shrink-0">{s.photo_url && <Image src={s.photo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
            <div className="flex-1 min-w-0"><p className="text-sm font-semibold truncate">{s.full_name}</p><p className="text-[10px] text-muted-foreground truncate">{s.specialties?.join(', ')}</p></div>
            <button onClick={() => respond(s.id, 'approve')} disabled={busy[s.id]} className="px-3 py-1.5 rounded-full bg-emerald-400/15 text-emerald-400 text-xs font-semibold disabled:opacity-50">Approve</button>
            <button onClick={() => respond(s.id, 'reject')} disabled={busy[s.id]} className="px-3 py-1.5 rounded-full bg-destructive/15 text-destructive text-xs font-semibold disabled:opacity-50">Decline</button>
          </div>
        )) : <EmptyState title="No pending requests" subtitle="Staff can request to join from their Staff dashboard." />}
      </div>

      <div>
        <h2 className="font-display font-bold text-sm mb-2">Approved staff ({approved.length})</h2>
        {approved.length ? approved.map(s => (
          <div key={s.id} className="flex items-center gap-2 p-3 rounded-xl bg-card border border-border mb-2">
            <div className="w-9 h-9 rounded-full overflow-hidden bg-secondary shrink-0">{s.photo_url && <Image src={s.photo_url} alt="" className="w-full h-full" fittingType="fill" />}</div>
            <div className="flex-1 min-w-0"><p className="text-sm font-semibold truncate">{s.full_name}</p><p className="text-[10px] text-muted-foreground truncate">{s.specialties?.join(', ')}</p></div>
            <StatusPill status="verified" />
            <button onClick={() => remove(s)} disabled={busy[s.id]} className="p-2 rounded-full bg-destructive/10 text-destructive disabled:opacity-50"><UserMinus className="w-3.5 h-3.5" /></button>
          </div>
        )) : <EmptyState title="No approved staff yet" />}
      </div>
    </div>
  );
}
