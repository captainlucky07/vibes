import { BadgeCheck } from 'lucide-react';
import { VERIFICATION_BADGES } from '@/lib/roles';

export default function VerificationBadge({ type, size = 'sm' }) {
  const badge = VERIFICATION_BADGES[type];
  if (!badge) return null;
  const dim = size === 'lg' ? 'w-5 h-5' : 'w-3.5 h-3.5';
  const text = size === 'lg' ? 'text-sm' : 'text-[10px]';
  return (
    <span className={`inline-flex items-center gap-1 font-semibold text-primary ${text}`} title={badge.label}>
      <BadgeCheck className={dim} />
      {size !== 'sm' && <span>{badge.label}</span>}
    </span>
  );
}
