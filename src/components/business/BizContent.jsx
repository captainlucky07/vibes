import { useEffect, useState } from 'react';
import { listPosts, createPost, updatePost } from '@/services/posts';
import { uploadFile } from '@/services/storage';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import EmptyState from '@/components/EmptyState';
import { useToast } from '@/components/ui/use-toast';
import { Image as ImageIcon, Plus, X, Loader2, Eye, EyeOff, Trash2, Heart, MessageCircle } from 'lucide-react';

const input = "w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary";

// Venue-side content manager: the posts (photos/videos) attached to this venue.
// Uses the shared Post entity — the same records that appear in the public
// Activity feed and on the venue profile "Media" tab.
export default function BizContent({ venue }) {
  const { user } = useCurrentUser();
  const { toast } = useToast();
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState({});
  const [composing, setComposing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [form, setForm] = useState({ media_url: '', caption: '', type: 'photo' });

  const load = async () => {
    setLoading(true);
    try {
      setPosts(await listPosts({ where: { venue_id: venue.id }, sort: '-created_date', limit: 100 }));
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [venue.id]);

  const onFile = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setUploading(true);
    try {
      const { file_url } = await uploadFile(f);
      setForm(s => ({ ...s, media_url: file_url, type: f.type.startsWith('video') ? 'video' : 'photo' }));
    } finally { setUploading(false); }
  };

  const create = async () => {
    if (!form.media_url && !form.caption) return;
    try {
      await createPost({
        user_id: user.id,
        user_name: venue.name,
        user_avatar: venue.logo_url,
        type: form.media_url ? form.type : 'checkin',
        media_url: form.media_url,
        caption: form.caption,
        venue_id: venue.id,
        venue_name: venue.name,
        status: 'active',
      });
      setComposing(false);
      setForm({ media_url: '', caption: '', type: 'photo' });
      toast({ title: 'Posted', description: 'Your content is live on the venue profile and feed.' });
      load();
    } catch (e) {
      toast({ title: 'Could not post', description: e?.message || 'Try again.', variant: 'destructive' });
    }
  };

  const setStatus = async (p, status) => {
    setBusy(b => ({ ...b, [p.id]: true }));
    try { await updatePost(p.id, { status }); await load(); }
    catch (e) { toast({ title: 'Action failed', description: e?.message, variant: 'destructive' }); }
    finally { setBusy(b => ({ ...b, [p.id]: false })); }
  };

  if (loading) return <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-display font-bold text-sm">Content</h2>
        <button onClick={() => setComposing(true)} className="text-xs flex items-center gap-1 text-primary font-semibold"><Plus className="w-3.5 h-3.5" />New post</button>
      </div>
      <p className="text-[11px] text-muted-foreground">Photos and videos posted here appear on your venue profile and in the public activity feed.</p>

      {posts.length ? (
        <div className="grid grid-cols-2 gap-3">
          {posts.map(p => (
            <div key={p.id} className={`rounded-2xl overflow-hidden bg-card border border-border ${p.status !== 'active' ? 'opacity-50' : ''}`}>
              <div className="relative aspect-square bg-secondary">
                {p.media_url && <Image src={p.media_url} alt="" className="w-full h-full" fittingType="fill" />}
                {p.type === 'video' && <span className="absolute top-2 left-2 text-[10px] font-bold px-1.5 py-0.5 rounded bg-black/60 text-white">VIDEO</span>}
              </div>
              <div className="p-2.5 space-y-1.5">
                {p.caption && <p className="text-[11px] line-clamp-2">{p.caption}</p>}
                <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
                  <span className="flex items-center gap-0.5"><Heart className="w-3 h-3" />{p.likes_count || 0}</span>
                  <span className="flex items-center gap-0.5"><MessageCircle className="w-3 h-3" />{p.comments_count || 0}</span>
                </div>
                <div className="flex gap-1.5 pt-1">
                  {p.status === 'active' ? (
                    <button onClick={() => setStatus(p, 'hidden')} disabled={busy[p.id]} className="flex-1 py-1.5 rounded-lg bg-secondary/60 border border-border text-[10px] font-semibold flex items-center justify-center gap-1"><EyeOff className="w-3 h-3" />Hide</button>
                  ) : (
                    <button onClick={() => setStatus(p, 'active')} disabled={busy[p.id]} className="flex-1 py-1.5 rounded-lg bg-emerald-400/15 text-emerald-400 text-[10px] font-semibold flex items-center justify-center gap-1"><Eye className="w-3 h-3" />Show</button>
                  )}
                  <button onClick={() => setStatus(p, 'removed')} disabled={busy[p.id]} className="py-1.5 px-2 rounded-lg bg-destructive/15 text-destructive text-[10px]"><Trash2 className="w-3 h-3" /></button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : <EmptyState title="No content yet" subtitle="Post photos and videos from inside your venue." icon={ImageIcon} />}

      {composing && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end" onClick={() => setComposing(false)}>
          <div className="w-full bg-card border-t border-border rounded-t-3xl p-5 animate-slide-up max-w-2xl mx-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4"><h2 className="font-display font-bold text-lg">New post</h2><button onClick={() => setComposing(false)} className="p-1.5 rounded-full bg-secondary"><X className="w-4 h-4" /></button></div>
            <div className="space-y-3">
              {form.media_url ? (
                <div className="relative aspect-video rounded-xl overflow-hidden">
                  <Image src={form.media_url} alt="" className="w-full h-full" fittingType="fill" />
                  <button onClick={() => setForm(s => ({ ...s, media_url: '' }))} className="absolute top-2 right-2 p-1.5 rounded-full bg-black/60"><X className="w-4 h-4" /></button>
                </div>
              ) : (
                <label className="block border-2 border-dashed border-border rounded-xl p-6 text-center text-sm text-muted-foreground cursor-pointer">
                  {uploading ? 'Uploading…' : 'Tap to upload a photo or video'}
                  <input type="file" accept="image/*,video/*" onChange={onFile} className="hidden" />
                </label>
              )}
              <textarea rows={3} className={input} placeholder="Caption" value={form.caption} onChange={e => setForm(s => ({ ...s, caption: e.target.value }))} />
              <button onClick={create} disabled={uploading || (!form.media_url && !form.caption)} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold disabled:opacity-50">Post</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
