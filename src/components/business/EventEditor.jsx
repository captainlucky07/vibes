import { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Image } from '@/components/ui/image';
import { GENRES } from '@/lib/nightlife';
import { X, Loader2, UploadCloud, Plus } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";
const CATS = ['Club night', 'Live DJ', 'Bottomless brunch', 'Rooftop', 'Concert', 'Sundowners', 'Private event', 'Other'];

export default function EventEditor({ venue, event, onClose, onSaved }) {
  const [form, setForm] = useState({
    title: event?.title || '', description: event?.description || '',
    start_time: event?.start_time ? new Date(event.start_time).toISOString().slice(0, 16) : '',
    end_time: event?.end_time ? new Date(event.end_time).toISOString().slice(0, 16) : '',
    music_genre: event?.music_genre || '', category: event?.category || '', flyer_url: event?.flyer_url || '',
    photos: event?.photos || [], hosts: event?.hosts || '', age_restriction: event?.age_restriction || '',
    capacity: event?.capacity || '', contact_info: event?.contact_info || '',
    ticket_info: event?.ticket_info || '', table_info: event?.table_info || '',
    has_tickets: event?.has_tickets || false, has_tables: event?.has_tables || false,
    price_from: event?.price_from || '',     publication_status: event?.publication_status || (venue.verified ? 'published' : 'draft'),
  });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm(s => ({ ...s, [k]: v }));

  const onFlyer = async (e) => { const f = e.target.files?.[0]; if (!f) return; const { file_url } = await base44.integrations.Core.UploadFile({ file: f }); set('flyer_url', file_url); };
  const onPhotos = async (e) => { const files = Array.from(e.target.files || []); for (const f of files) { const { file_url } = await base44.integrations.Core.UploadFile({ file: f }); set('photos', [...form.photos, file_url]); } };

  const save = async () => {
    if (!form.title || !form.start_time) return;
    setSaving(true);
    try {
      const payload = {
        title: form.title, venue_id: venue.id, venue_name: venue.name,
        start_time: new Date(form.start_time).toISOString(),
        end_time: form.end_time ? new Date(form.end_time).toISOString() : undefined,
        description: form.description, music_genre: form.music_genre, category: form.category,
        flyer_url: form.flyer_url, photos: form.photos, hosts: form.hosts, age_restriction: form.age_restriction,
        capacity: form.capacity === '' ? undefined : Number(form.capacity), contact_info: form.contact_info,
        ticket_info: form.ticket_info, table_info: form.table_info, has_tickets: form.has_tickets,
        has_tables: form.has_tables, price_from: form.price_from === '' ? undefined : Number(form.price_from),
        publication_status: form.publication_status, status: 'scheduled',
      };
      if (event) await base44.entities.Event.update(event.id, payload);
      else await base44.entities.Event.create(payload);
      onSaved();
    } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end" onClick={onClose}>
      <div className="w-full bg-card border-t border-border rounded-t-3xl p-5 animate-slide-up max-w-2xl mx-auto max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display font-bold text-lg">{event ? 'Edit event' : 'New event'}</h2>
          <button onClick={onClose} className="p-1.5 rounded-full bg-secondary"><X className="w-4 h-4" /></button>
        </div>
        <div className="space-y-3">
          <div className="w-full h-36 rounded-xl overflow-hidden bg-secondary border border-border relative">
            {form.flyer_url ? <Image src={form.flyer_url} alt="" className="w-full h-full" fittingType="fill" /> : <div className="w-full h-full flex items-center justify-center text-xs text-muted-foreground">Upload flyer</div>}
            <label className="absolute bottom-2 right-2 p-2 rounded-full bg-primary text-primary-foreground cursor-pointer"><UploadCloud className="w-4 h-4" /><input type="file" accept="image/*" className="hidden" onChange={onFlyer} /></label>
          </div>
          <input className={input} placeholder="Event title" value={form.title} onChange={e => set('title', e.target.value)} />
          <div className="grid grid-cols-2 gap-3">
            <F l="Start"><input type="datetime-local" className={input} value={form.start_time} onChange={e => set('start_time', e.target.value)} /></F>
            <F l="End (optional)"><input type="datetime-local" className={input} value={form.end_time} onChange={e => set('end_time', e.target.value)} /></F>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <F l="Music genre"><select className={input} value={form.music_genre} onChange={e => set('music_genre', e.target.value)}><option value="">Select…</option>{GENRES.map(g => <option key={g} value={g}>{g}</option>)}</select></F>
            <F l="Category"><select className={input} value={form.category} onChange={e => set('category', e.target.value)}><option value="">Select…</option>{CATS.map(c => <option key={c} value={c}>{c}</option>)}</select></F>
          </div>
          <F l="Description"><textarea rows={3} className={input} value={form.description} onChange={e => set('description', e.target.value)} /></F>
          <div className="grid grid-cols-2 gap-3">
            <F l="Hosts"><input className={input} value={form.hosts} onChange={e => set('hosts', e.target.value)} /></F>
            <F l="Age restriction"><input className={input} value={form.age_restriction} placeholder="18+" onChange={e => set('age_restriction', e.target.value)} /></F>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <F l="Capacity"><input type="number" className={input} value={form.capacity} onChange={e => set('capacity', e.target.value)} /></F>
            <F l="Contact info"><input className={input} value={form.contact_info} onChange={e => set('contact_info', e.target.value)} /></F>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <F l="Price from (R)"><input type="number" className={input} value={form.price_from} onChange={e => set('price_from', e.target.value)} /></F>
            <F l="Publication"><select className={input} value={form.publication_status} onChange={e => set('publication_status', e.target.value)}><option value="draft">Draft</option><option value="published" disabled={!venue.verified}>Published{!venue.verified ? ' (verify first)' : ''}</option><option value="cancelled">Cancelled</option><option value="completed">Completed</option></select></F>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-secondary/60 border border-border text-sm"><input type="checkbox" checked={form.has_tickets} onChange={e => set('has_tickets', e.target.checked)} className="accent-primary" />Tickets</label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-secondary/60 border border-border text-sm"><input type="checkbox" checked={form.has_tables} onChange={e => set('has_tables', e.target.checked)} className="accent-primary" />Tables</label>
          </div>
          <F l="Ticket info"><input className={input} value={form.ticket_info} onChange={e => set('ticket_info', e.target.value)} placeholder="Where to buy / price tiers" /></F>
          <F l="Table info"><input className={input} value={form.table_info} onChange={e => set('table_info', e.target.value)} placeholder="Table packages" /></F>
          <F l="Event photos">
            <label className="block p-3 rounded-xl border-2 border-dashed border-border cursor-pointer text-xs text-muted-foreground flex items-center gap-2"><Plus className="w-4 h-4" />Add photos<input type="file" accept="image/*" multiple className="hidden" onChange={onPhotos} /></label>
            {form.photos.length > 0 && <div className="grid grid-cols-4 gap-1.5 mt-2">{form.photos.map((p, i) => <div key={i} className="aspect-square rounded-lg overflow-hidden bg-secondary"><Image src={p} alt="" className="w-full h-full" fittingType="fill" /></div>)}</div>}
          </F>
          <button onClick={save} disabled={saving || !form.title || !form.start_time} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold flex items-center justify-center gap-2 disabled:opacity-50">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}{event ? 'Save changes' : 'Create event'}
          </button>
        </div>
      </div>
    </div>
  );
}

function F({ l, children }) { return <div className="space-y-1.5"><label className="text-xs font-semibold text-muted-foreground">{l}</label>{children}</div>; }
