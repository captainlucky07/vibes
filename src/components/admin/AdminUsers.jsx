import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { adminSetUserStatus } from '@/api/profile';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { Users, Ban, Check, Loader2, Search } from 'lucide-react';

export default function AdminUsers() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState({});

  const load = async () => {
    setLoading(true);
    try { setUsers(await base44.entities.User.list('-created_date', 200)); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const setStatus = async (u, status) => {
    setBusy(b => ({ ...b, [u.id]: true }));
    try { await adminSetUserStatus(u.id, status); await load(); }
    finally { setBusy(b => ({ ...b, [u.id]: false })); }
  };

  const filtered = users.filter(u => !q || (u.email || '').toLowerCase().includes(q.toLowerCase()) || (u.display_name || '').toLowerCase().includes(q.toLowerCase()));

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm" placeholder="Search by name or email" value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {filtered.length ? filtered.map(u => (
        <div key={u.id} className="flex items-center gap-3 p-3 rounded-2xl bg-card border border-border">
          <div className="w-9 h-9 rounded-full bg-secondary flex items-center justify-center text-sm font-bold">{(u.display_name || u.email || 'U')[0]}</div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold truncate">{u.display_name || u.email}</p>
            <p className="text-[10px] text-muted-foreground truncate">{u.email} · {u.role}</p>
          </div>
          <StatusPill status={u.status === 'active' ? 'approved' : u.status === 'suspended' ? 'suspended' : u.status === 'deactivated' ? 'rejected' : 'none'} />
          {u.status === 'active' ? (
            <button onClick={() => setStatus(u, 'suspended')} disabled={busy[u.id]} className="p-2 rounded-lg bg-destructive/15 text-destructive"><Ban className="w-3.5 h-3.5" /></button>
          ) : (
            <button onClick={() => setStatus(u, 'active')} disabled={busy[u.id]} className="p-2 rounded-lg bg-emerald-400/15 text-emerald-400"><Check className="w-3.5 h-3.5" /></button>
          )}
        </div>
      )) : <EmptyState title="No users found" icon={Users} />}
    </div>
  );
}
