import { vibeInfo } from '@/lib/nightlife';

export default function VibeBadge({ score, size = 'sm' }) {
  const v = vibeInfo(score);
  const sizes = { sm: 'text-[10px] px-1.5 py-0.5', md: 'text-xs px-2 py-1' };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-black/50 backdrop-blur border border-white/10 ${sizes[size]}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${v.dot} ${score >= 65 ? 'animate-pulse-glow' : ''}`} />
      <span className={`font-semibold ${v.text}`}>{v.label}</span>
    </span>
  );
}
