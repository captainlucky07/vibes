import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listBusinessApplications } from '@/services/businesses';
import {
  listArtists, updateArtist,
  listPromoterProfiles, updatePromoterProfile,
  listStaffProfiles, updateStaffProfile,
} from '@/services/artists';
import { listVerificationDocuments } from '@/services/verification';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { ShieldCheck, FileText, Building2, Music2, Megaphone, Users, ArrowLeft, Loader2, MessageSquare } from 'lucide-react';

export default function Verification() {
  const { user } = useCurrentUser();
  const nav = useNavigate();
  const [bizApp, setBizApp] = useState(null);
  const [artist, setArtist] = useState(null);
  const [promoter, setPromoter] = useState(null);
  const [staff, setStaff] = useState(null);
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [b, a, p, s, d] = await Promise.all([
        listBusinessApplications({ where: { owner_id: user.id }, sort: '-created_date', limit: 5 }).catch(() => []),
        listArtists({ where: { user_id: user.id }, sort: '-created_date', limit: 5 }).catch(() => []),
        listPromoterProfiles({ where: { user_id: user.id }, sort: '-created_date', limit: 5 }).catch(() => []),
        listStaffProfiles({ where: { user_id: user.id }, sort: '-created_date', limit: 5 }).catch(() => []),
        listVerificationDocuments({ where: { owner_id: user.id }, sort: '-created_date', limit: 50 }).catch(() => []),
      ]);
      setBizApp(b[0] || null); setArtist(a[0] || null); setPromoter(p[0] || null); setStaff(s[0] || null); setDocs(d);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [user?.id]);

  if (!user) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;

  const apply = async (type) => {
    setBusy(true);
    try {
      if (type === 'artist' && artist) await updateArtist(artist.id, { verification_status: 'pending' });
      if (type === 'promoter' && promoter) await updatePromoterProfile(promoter.id, { verification_status: 'pending' });
      if (type === 'staff' && staff) await updateStaffProfile(staff.id, { verification_status: 'pending' });
      await load();
    } finally { setBusy(false); }
  };

  return (
    <div className="pb-10 px-4 pt-4 animate-fade-in">
      <div className="flex items-center gap-3 mb-5">
        <button onClick={() => nav('/profile')} className="p-2 rounded-full bg-secondary/60"><ArrowLeft className="w-4 h-4" /></button>
        <h1 className="font-display font-extrabold text-xl">Verification</h1>
      </div>
      <p className="text-xs text-muted-foreground -mt-3 mb-5">Verification proves you're the real deal. It never happens automatically — every application is reviewed by our team.</p>

      {loading ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div> : (
        <div className="space-y-3">
          {(user.primary_role === 'business' || (user.roles || []).includes('business')) && (
            <Card icon={Building2} title="Business Verification"
              status={bizApp?.status || 'none'}
              feedback={bizApp?.admin_feedback}
              action={!bizApp ? { label: 'Register your business', onClick: () => nav('/business/register') }
                : bizApp.status === 'approved' ? null
                : { label: 'Continue application', onClick: () => nav('/business/register') }} />
          )}

          {(user.primary_role === 'dj' || (user.roles || []).includes('dj')) && (
            <Card icon={Music2} title="Artist Verification"
              status={artist?.verification_status || 'none'}
              feedback={artist?.admin_feedback}
              action={!artist ? { label: 'Create artist profile', onClick: () => nav('/artist/dashboard') }
                : artist.verification_status === 'none' || artist.verification_status === 'rejected' ? { label: 'Apply for verification', onClick: () => apply('artist'), busy }
                : null} />
          )}

          {(user.primary_role === 'promoter' || (user.roles || []).includes('promoter')) && (
            <Card icon={Megaphone} title="Promoter Verification"
              status={promoter?.verification_status || 'none'}
              feedback={promoter?.admin_feedback}
              action={!promoter ? { label: 'Create promoter profile', onClick: () => nav('/promoter/dashboard') }
                : promoter.verification_status === 'none' || promoter.verification_status === 'rejected' ? { label: 'Apply for verification', onClick: () => apply('promoter'), busy }
                : null} />
          )}

          {(user.primary_role === 'staff' || (user.roles || []).includes('staff')) && (
            <Card icon={Users} title="Service Staff Verification"
              status={staff?.verification_status || 'none'}
              feedback={staff?.admin_feedback}
              sub={staff?.venue_name ? `Associated with ${staff.venue_name} · ${staff.association_status}` : 'No venue linked yet'}
              action={!staff ? { label: 'Create staff profile', onClick: () => nav('/staff/dashboard') }
                : staff.verification_status === 'none' || staff.verification_status === 'rejected' ? { label: 'Apply for verification', onClick: () => apply('staff'), busy }
                : null} />
          )}

          {!['business', 'dj', 'promoter', 'staff'].some(r => (user.roles || []).includes(r) || user.primary_role === r) && (
            <EmptyState title="No verification available" subtitle="Verification is for businesses, artists, promoters and service staff." icon={ShieldCheck} />
          )}

          {docs.length > 0 && (
            <div className="mt-5">
              <h2 className="font-display font-bold text-sm mb-2 flex items-center gap-1.5"><FileText className="w-4 h-4" />Your documents</h2>
              <div className="space-y-2">
                {docs.map(d => (
                  <div key={d.id} className="flex items-center gap-2 p-3 rounded-xl bg-card border border-border">
                    <FileText className="w-4 h-4 text-primary" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{d.document_label || d.document_type}</p>
                      <p className="text-[10px] text-muted-foreground truncate">{d.file_name}</p>
                    </div>
                    <span className="text-[10px] text-muted-foreground capitalize">{d.status}</span>
                  </div>
                ))}
              </div>
              <p className="text-[10px] text-muted-foreground mt-2">Documents are private. Only you and platform admins can view them.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Card({ icon: Icon, title, status, feedback, sub, action }) {
  return (
    <div className="p-4 rounded-2xl bg-card border border-border">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl bg-primary/15 flex items-center justify-center"><Icon className="w-4 h-4 text-primary" /></div>
          <h3 className="font-display font-bold text-sm">{title}</h3>
        </div>
        <StatusPill status={status} />
      </div>
      {sub && <p className="text-[11px] text-muted-foreground mt-2">{sub}</p>}
      {feedback && <div className="mt-2 p-2.5 rounded-xl bg-secondary/60 flex items-start gap-1.5"><MessageSquare className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" /><p className="text-[11px] text-muted-foreground">{feedback}</p></div>}
      {action && <button onClick={action.onClick} disabled={action.busy} className="w-full mt-3 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-50">{action.busy ? 'Submitting…' : action.label}</button>}
    </div>
  );
}
