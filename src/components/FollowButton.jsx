import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useFollows } from '@/hooks/useCurrentUser';

export default function FollowButton({ targetType, targetId, size = 'sm', variant: customVariant, label = 'Follow' }) {
  const { ids, toggle } = useFollows(targetType);
  const [busy, setBusy] = useState(false);
  const following = ids.has(targetId);
  const onClick = async () => {
    setBusy(true);
    try { await toggle(targetId, !following); } finally { setBusy(false); }
  };
  const variant = customVariant || (following ? 'secondary' : 'default');
  return (
    <Button size={size} variant={variant} disabled={busy} onClick={onClick}>
      {following ? 'Following' : label}
    </Button>
  );
}
