import { useEffect, useState } from 'react';
import { listPosts, createPost, createLike, deleteLikes } from '@/services/posts';
import { listComments, createComment } from '@/services/comments';
import { listVenues } from '@/services/venues';
import { uploadFile } from '@/services/storage';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { Image } from '@/components/ui/image';
import { formatDistanceToNow } from 'date-fns';
import { Heart, MessageCircle, Share2, MapPin, Plus, X, Send, BadgeCheck } from 'lucide-react';
import EmptyState from '@/components/EmptyState';

function PostCard({ post, user, onLike, onComment }) {
  const [liked, setLiked] = useState(false);
  const [likeCount, setLikeCount] = useState(post.likes_count || 0);
  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState([]);
  const [text, setText] = useState('');

  useEffect(() => {
    if (user) setLiked(false);
  }, [user?.id]);

  const toggleLike = async () => {
    if (!user) return;
    if (liked) {
      setLiked(false); setLikeCount(c => c - 1);
      await deleteLikes({ userId: user.id, postId: post.id });
    } else {
      setLiked(true); setLikeCount(c => c + 1);
      await createLike({ userId: user.id, postId: post.id });
    }
  };

  const loadComments = async () => {
    const c = await listComments({ where: { post_id: post.id, status: 'active' }, sort: '-created_date', limit: 50 });
    setComments(c);
  };
  const toggleComments = () => {
    if (!showComments) loadComments();
    setShowComments(s => !s);
  };
  const submitComment = async () => {
    if (!text.trim() || !user) return;
    const c = await createComment({ post_id: post.id, user_id: user.id, user_name: user.full_name || user.email, user_avatar: user.avatar_url, text: text.trim() });
    setComments(prev => [c, ...prev]);
    setText('');
  };

  return (
    <div className="px-4 py-3 border-b border-border">
      <div className="flex items-center gap-2 mb-2">
        <div className="w-8 h-8 rounded-full overflow-hidden bg-secondary">
          {post.user_avatar && <Image src={post.user_avatar} alt="" className="w-full h-full" fittingType="fill" />}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1"><span className="text-sm font-semibold truncate">{post.user_name || 'User'}</span><BadgeCheck className="w-3 h-3 text-primary" /></div>
          <div className="text-[10px] text-muted-foreground flex items-center gap-1">
            {post.venue_name && <><MapPin className="w-2.5 h-2.5" />{post.venue_name} · </>}
            {formatDistanceToNow(new Date(post.created_date), { addSuffix: true })}
          </div>
        </div>
      </div>
      {post.media_url && (
        <div className="relative rounded-2xl overflow-hidden bg-secondary aspect-[4/5] mb-2">
          <Image src={post.media_url} alt="" className="w-full h-full" fittingType="fill" />
        </div>
      )}
      {post.caption && <p className="text-sm mb-2 whitespace-pre-wrap">{post.caption}</p>}
      <div className="flex items-center gap-4 text-muted-foreground">
        <button onClick={toggleLike} className="flex items-center gap-1 text-sm hover:text-primary transition-colors">
          <Heart className={`w-4 h-4 ${liked ? 'fill-magenta text-magenta' : ''}`} /> {likeCount}
        </button>
        <button onClick={toggleComments} className="flex items-center gap-1 text-sm hover:text-foreground transition-colors">
          <MessageCircle className="w-4 h-4" /> {post.comments_count || 0}
        </button>
        <button className="flex items-center gap-1 text-sm hover:text-foreground transition-colors"><Share2 className="w-4 h-4" /></button>
      </div>
      {showComments && (
        <div className="mt-3 space-y-2">
          <div className="flex gap-2">
            <input value={text} onChange={e => setText(e.target.value)} placeholder="Add a comment…" className="flex-1 px-3 py-1.5 rounded-full bg-secondary/60 border border-border text-xs focus:outline-none" />
            <button onClick={submitComment} className="p-2 rounded-full bg-primary text-primary-foreground"><Send className="w-3.5 h-3.5" /></button>
          </div>
          {comments.map(c => (
            <div key={c.id} className="flex gap-2">
              <div className="w-6 h-6 rounded-full overflow-hidden bg-secondary shrink-0">{c.user_avatar && <Image src={c.user_avatar} alt="" className="w-full h-full" fittingType="fill" />}</div>
              <div className="bg-secondary/60 rounded-xl px-3 py-1.5 flex-1">
                <span className="text-xs font-semibold">{c.user_name}</span>
                <p className="text-xs">{c.text}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Activity() {
  const { user } = useCurrentUser();
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [composing, setComposing] = useState(false);
  const [caption, setCaption] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [venueId, setVenueId] = useState('');
  const [venues, setVenues] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [p, v] = await Promise.all([
        listPosts({ where: { status: 'active' }, sort: '-created_date', limit: 30 }),
        listVenues({ sort: '-created_date', limit: 50 }),
      ]);
      setPosts(p); setVenues(v);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const onFile = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setBusy(true);
    try {
      const { file_url } = await uploadFile(f);
      setMediaUrl(file_url);
    } finally { setBusy(false); }
  };

  const submit = async () => {
    if (!user || (!caption && !mediaUrl)) return;
    const venue = venues.find(v => v.id === venueId);
    await createPost({
      user_id: user.id, user_name: user.full_name || user.email, user_avatar: user.avatar_url,
      type: mediaUrl ? 'photo' : 'checkin', media_url: mediaUrl, caption,
      venue_id: venueId || undefined, venue_name: venue?.name,
    });
    setComposing(false); setCaption(''); setMediaUrl(''); setVenueId('');
    load();
  };

  return (
    <div className="pb-6 animate-fade-in">
      <div className="px-4 pt-4 flex items-center justify-between">
        <h1 className="font-display font-extrabold text-2xl">Activity</h1>
        <button onClick={() => setComposing(true)} className="p-2 rounded-full bg-primary text-primary-foreground"><Plus className="w-5 h-5" /></button>
      </div>

      {loading ? <p className="text-sm text-muted-foreground px-4 mt-4">Loading…</p> : posts.length ? (
        <div className="mt-2">{posts.map(p => <PostCard key={p.id} post={p} user={user} />)}</div>
      ) : <EmptyState title="No posts yet" subtitle="Be the first to share your night out." />}

      {composing && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end" onClick={() => setComposing(false)}>
          <div className="w-full bg-card border-t border-border rounded-t-3xl p-5 animate-slide-up" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display font-bold text-lg">Share your night</h2>
              <button onClick={() => setComposing(false)} className="p-1.5 rounded-full bg-secondary"><X className="w-4 h-4" /></button>
            </div>
            <div className="space-y-3">
              {mediaUrl ? (
                <div className="relative aspect-video rounded-xl overflow-hidden">
                  <Image src={mediaUrl} alt="" className="w-full h-full" fittingType="fill" />
                  <button onClick={() => setMediaUrl('')} className="absolute top-2 right-2 p-1.5 rounded-full bg-black/60"><X className="w-4 h-4" /></button>
                </div>
              ) : (
                <label className="block border-2 border-dashed border-border rounded-xl p-6 text-center text-sm text-muted-foreground cursor-pointer">
                  {busy ? 'Uploading…' : 'Tap to upload a photo'}
                  <input type="file" accept="image/*" onChange={onFile} className="hidden" />
                </label>
              )}
              <textarea value={caption} onChange={e => setCaption(e.target.value)} placeholder="What's the vibe?" rows={3} className="w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary resize-none" />
              <select value={venueId} onChange={e => setVenueId(e.target.value)} className="w-full px-3 py-2.5 rounded-xl bg-secondary/60 border border-border text-sm focus:outline-none">
                <option value="">Tag a venue (optional)</option>
                {venues.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
              <button onClick={submit} disabled={busy || (!caption && !mediaUrl)} className="w-full py-3 rounded-xl bg-primary text-primary-foreground font-semibold disabled:opacity-50">Post</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
