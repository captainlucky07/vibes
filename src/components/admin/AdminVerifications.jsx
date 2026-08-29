import { useEffect, useState } from 'react';
import {
  listArtists, updateArtist,
  listPromoterProfiles, updatePromoterProfile,
  listStaffProfiles, updateStaffProfile,
  respondStaffAssociation,
} from '@/services/artists';
import { Image } from '@/components/ui/image';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { Music2, Megaphone, Users, Check, X, Ban, Loader2 } from 'lucide-react';

export default function AdminVerifications() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState({});

  const load = async () => {
    setLoading(true);
    try {
      const [a, p, s] = await Promise.all([
        listArtists({ sort: '-created_date', limit: 200 }),
        listPromoterProfiles({ sort: '-created_date', limit: 200 }),
        listStaffProfiles({ sort: '-created_date', limit: 200 }),
      ]);
      const list = [
        ...a.filter(x => x.verification_status === 'pending').map(x => ({ ...x, _type: 'artist', _label: x.stage_name, _sub: x.city, _icon: Music2 })),
        ...p.filter(x => x.verification_status === 'pending').map(x => ({ ...x, _type: 'promoter', _label: x.organization_name, _sub: x.city, _icon: Megaphone })),
        ...s.filter(x => x.verification_status === 'pending' || x.association_status === 'pending').map(x => ({ ...x, _type: 'staff', _label: x.full_name, _sub: x.venue_name ? `${x.venue_name} · ${x.association_status}` : x.city, _icon: Users })),
      ];
      setItems(list);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const act = async (item, action) => {
    setBusy(b => ({ ...b, [item.id + item._type]: true }));
    try {
      const updateProfile = (patch) =>
        item._type === 'artist' ? updateArtist(item.id, patch)
          : item._type === 'promoter' ? updatePromoterProfile(item.id, patch)
            : updateStaffProfile(item.id, patch);
      if (action === 'approve') {
        if (item._type === 'staff') {
          await respondStaffAssociation({ staffProfileId: item.id, action: 'approve' });
        } else {
          await updateProfile({ verification_status: 'verified', verified: true });
        }
      } else if (action === 'reject') {
        if (item._type === 'staff') await respondStaffAssociation({ staffProfileId: item.id, action: 'reject' });
        else await updateProfile({ verification_status: 'rejected' });
      } else if (action === 'suspend') {
        await updateProfile({ verification_status: 'suspended', verified: false });
      }
      await load();
    } finally { setBusy(b => ({ ...b, [item.id + item._type]: false })); }
  };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-3">
      {items.length ? items.map(item => (
        <div key={item._type + item.id} className="p-4 rounded-2xl bg-card border border-border">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg overflow-hidden bg-secondary shrink-0">
              {(item.photo_url || item.photo_url) && <Image src={item.photo_url} alt="" className="w-full h-full" fittingType="fill" />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold truncate">{item._label}</p>
              <p className="text-[10px] text-muted-foreground truncate capitalize">{item._type} · {item._sub}</p>
            </div>
            <StatusPill status={item._type === 'staff' ? (item.association_status === 'pending' ? 'pending' : item.verification_status) : item.verification_status} />
          </div>
          <div className="flex gap-1.5 mt-2">
            <button onClick={() => act(item, 'approve')} disabled={busy[item.id + item._type]} className="flex-1 py-2 rounded-lg bg-emerald-400/15 text-emerald-400 text-xs font-semibold flex items-center justify-center gap-1"><Check className="w-3 h-3" />Approve</button>
            <button onClick={() => act(item, 'reject')} disabled={busy[item.id + item._type]} className="flex-1 py-2 rounded-lg bg-destructive/15 text-destructive text-xs font-semibold flex items-center justify-center gap-1"><X className="w-3 h-3" />Reject</button>
            <button onClick={() => act(item, 'suspend')} disabled={busy[item.id + item._type]} className="py-2 px-2 rounded-lg bg-secondary/60 text-xs"><Ban className="w-3 h-3" /></button>
          </div>
        </div>
      )) : <EmptyState title="No pending verifications" subtitle="Artist, promoter and staff requests appear here." icon={Music2} />}
    </div>
  );
}
