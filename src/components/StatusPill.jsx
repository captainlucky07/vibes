import { statusInfo } from '@/lib/roles';

export default function StatusPill({ status, size = 'sm' }) {
  const info = statusInfo(status);
  const pad = size === 'lg' ? 'px-3 py-1.5 text-xs' : 'px-2.5 py-1 text-[10px]';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full font-semibold ${info.bg} ${info.color} ${pad}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${info.dot} ${status === 'under_review' || status === 'more_info' ? 'animate-pulse' : ''}`} />
      {info.label}
    </span>
  );
}
