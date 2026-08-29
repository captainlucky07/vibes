import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { base44 } from '@/api/base44Client';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { QrCode, CheckCircle2 } from 'lucide-react';

export default function CheckInButton({ venueId, venueName, eventId, eventName, label }) {
  const { user, refetch } = useCurrentUser();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [awarded, setAwarded] = useState(0);
  const [error, setError] = useState('');

  // The server owns check-in validation, the reward ledger and the balance.
  // The client only requests the action (see functions/awardCheckInCoins.js).
  const handle = async () => {
    if (!user || !venueId) return;
    setBusy(true);
    setError('');
    try {
      const res = await base44.functions.invoke('awardCheckInCoins', {
        venue_id: venueId,
        event_id: eventId || undefined,
      });
      if (res?.data?.error) throw new Error(res.data.error);
      setAwarded(res?.data?.coins_awarded || 0);
      setDone(true);
      refetch();
    } catch (e) {
      setError(e?.message || 'Could not check in. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Button variant="secondary" className="w-full" disabled>
        <CheckCircle2 className="w-4 h-4 mr-1.5 text-emerald-400" /> Checked in{awarded > 0 ? ` · +${awarded} coins` : ''}
      </Button>
    );
  }
  return (
    <div className="space-y-1.5">
      <Button className="w-full" onClick={handle} disabled={busy}>
        <QrCode className="w-4 h-4 mr-1.5" /> {busy ? 'Checking in…' : (label || 'Check in here')}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
