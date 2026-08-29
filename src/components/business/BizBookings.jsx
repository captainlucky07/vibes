import { useEffect, useState } from 'react';
import { listBookings, createBooking, updateBooking } from '@/services/bookings';
import { listEvents } from '@/services/events';
import { listStaffProfiles } from '@/services/artists';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import StatusPill from '@/components/StatusPill';
import EmptyState from '@/components/EmptyState';
import { useToast } from '@/components/ui/use-toast';
import { Plus, X, BookMarked } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";
const STATUSES = ['pending', 'confirmed', 'declined', 'cancelled', 'completed'];

export default function BizBookings({ venue }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const [bookings, setBookings] = useState([]);
  const [events, setEvents] = useState([]);
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState({});
  const [form, setForm] = useState({ customer_name: '', customer_phone: '', date: '', time: '', event_id: '', package_name: '', guests: 1, preferred_staff_id: '', notes: '' });

  const load = async () => {
    setLoading(true);
    try {
      const [b, e, s] = await Promise.all([
        listBookings({ where: { venue_id: venue.id }, sort: '-created_date', limit: 100 }),
        listEvents({ where: { venue_id: venue.id }, sort: '-start_time', limit: 50 }),
        listStaffProfiles({ where: { venue_id: venue.id, association_status: 'approved' }, sort: '-created_date', limit: 50 }),
      ]);
      setBookings(b); setEvents(e); setStaff(s);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [venue.id]);

  const genRef = () => 'VB-' + Math.random().toString(36).slice(2, 7).toUpperCase();

  const create = async () => {
    if (!form.customer_name || !form.date) return;
    const ev = events.find(x => x.id === form.event_id);
    const sm = staff.find(x => x.id === form.preferred_staff_id);
    await createBooking({
      venue_id: venue.id, venue_name: venue.name, venue_owner_id: user.id,
      customer_name: form.customer_name, customer_phone: form.customer_phone,
      date: form.date, time: form.time, event_id: form.event_id || undefined, event_name: ev?.title,
      package_name: form.package_name, guests: Number(form.guests) || 1,
      preferred_staff_id: form.preferred_staff_id || undefined, preferred_staff_name: sm?.full_name,
      notes: form.notes, status: 'pending', reference: genRef(),
    });
    setCreating(false);
    setForm({ customer_name: '', customer_phone: '', date: '', time: '', event_id: '', package_name: '', guests: 1, preferred_staff_id: '', notes: '' });
    load();
  };
  const setStatus = async (b, status) => {
    setBusy(x => ({ ...x, [b.id]: true }));
    try { await updateBooking(b.id, { status }); await load(); }
    finally { setBusy(x => ({ ...x, [b.id]: false })); }
  };

  if (loading) return <p className="text-sm text-muted-foreground">Loading bookings…</p>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-display font-bold text-sm">Bookings</h2>
        <button onClick={() => setCreating(true)} className="text-xs flex items-center gap-1 text-primary font-semibold"><Plus className="w-3.5 h-3.5" />Add booking</button>
      </div>
      <p className="text-[11px] text-muted-foreground">Table & package booking requests. Real customer booking flow and payments arrive later — for now you can log requests manually.</p>

      {bookings.length ? bookings.map(b => (
        <div key={b.id} className="p-3 rounded-2xl bg-card border border-border">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">{b.customer_name || 'Walk-in'}</p>
              <p className="text-[10px] text-muted-foreground">{b.date} {b.time && `· ${b.time}`} · {b.guests} guest(s) · {b.reference}</p>
              {b.package_name && <p className="text-[10px] text-muted-foreground">{b.package_name}</p>}
            </div>
            <StatusPill status={b.status === 'completed' ? 'verified' : b.status === 'confirmed' ? 'verified' : b.status === 'declined' ? 'rejected' : b.status === 'cancelled' ? 'rejected' : 'pending'} />
          </div>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {b.status === 'pending' && <Act label="Confirm" onClick={() => setStatus(b, 'confirmed')} disabled={busy[b.id]} />}
            {b.status === 'confirmed' && <Act label="Complete" onClick={() => setStatus(b, 'completed')} disabled={busy[b.id]} />}
            {(b.status === 'pending' || b.status === 'confirmed') && <Act label="Decline" danger onClick={() => setStatus(b, 'declined')} disabled={busy[b.id]} />}
          </div>
        </div>
      )) : <EmptyState title="No bookings yet" subtitle="Booking requests will appear here." icon={BookMarked} />}

      {creating && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end" onClick={() => setCreating(false)}>
          <div className="w-full bg-card border-t border-border rounded-t-3xl p-5 animate-slide-up max-w-2xl mx-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4"><h2 className="font-display font-bold text-lg">New booking</h2><button onClick={() => setCreating(false)} className="p-1.5 rounded-full bg-secondary"><X className="w-4 h-4" /></button></div>
            <div className="space-y-3">
              <input className={input} placeholder="Customer name" value={form.customer_name} onChange={e => setForm({ ...form, customer_name: e.target.value })} />
              <input className={input} placeholder="Customer phone" value={form.customer_phone} onChange={e => setForm({ ...form, customer_phone: e.target.value })} />
              <div className="grid grid-cols-2 gap-3">
                <input type="date" className={input} value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} />
                <input type="time" className={input} value={form.time} onChange={e => setForm({ ...form, time: e.target.value })} />
              </div>
              <select className={input} value={form.event_id} onChange={e => setForm({ ...form, event_id: e.target.value })}>
                <option value="">No specific event</option>
                {events.map(ev => <option key={ev.id} value={ev.id}>{ev.title}</option>)}
              </select>
              <input className={input} placeholder="Table / package" value={form.package_name} onChange={e => setForm({ ...form, package_name: e.target.value })} />
              <div className="grid grid-cols-2 gap-3">
                <input type="number" min="1" className={input} placeholder="Guests" value={form.guests} onChange={e => setForm({ ...form, guests: e.target.value })} />
                <select className={input} value={form.preferred_staff_id} onChange={e => setForm({ ...form, preferred_staff_id: e.target.value })}>
                  <option value="">No preferred staff</option>
                  {staff.map(s => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                </select>
              </div>
              <textarea rows={2} className={input} placeholder="Notes" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
              <button onClick={create} disabled={!form.customer_name || !form.date} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold disabled:opacity-50">Create booking</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Act({ label, onClick, danger, disabled }) {
  return <button onClick={onClick} disabled={disabled} className={`px-3 py-1.5 rounded-full text-xs font-semibold ${danger ? 'bg-destructive/15 text-destructive' : 'bg-emerald-400/15 text-emerald-400'} disabled:opacity-50`}>{label}</button>;
}
