import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';

// The ONLY sanctioned path for creating a CheckIn and awarding Vibe Coins.
//
// Phase 0.5 scope: prevent unauthorized coin manipulation. The client requests
// a check-in for a venue (optionally tied to an event); the server validates,
// writes the CheckIn + an append-only RewardTransaction, and recomputes the
// balance from the ledger. The client never writes RewardTransaction or
// coin_balance directly (blocked by RLS).
//
// Later (Phase 7): QR / geofence / time-window verification is added here.
// The `verified` flag stays false until those controls exist.

const CHECK_IN_REWARD = 10;

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (user.status && user.status !== 'active') {
      return Response.json({ error: 'Account is not active' }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const venueId = String(body.venue_id || '').trim();
    const eventId = body.event_id ? String(body.event_id).trim() : undefined;
    if (!venueId) return Response.json({ error: 'venue_id required' }, { status: 400 });

    const svc = base44.asServiceRole;

    const venue = await svc.entities.Venue.get(venueId).catch(() => null);
    if (!venue) return Response.json({ error: 'Venue not found' }, { status: 404 });

    let event = null;
    if (eventId) {
      event = await svc.entities.Event.get(eventId).catch(() => null);
      if (!event || event.venue_id !== venueId) {
        return Response.json({ error: 'Event does not belong to this venue' }, { status: 400 });
      }
    }

    // One reward per venue per day; when an event is specified, one per event per day.
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const recent = await svc.entities.CheckIn.filter(
      { user_id: user.id, venue_id: venueId },
      '-created_date',
      50,
    );
    const alreadyRewardedToday = recent.some((c) => {
      if (new Date(c.created_date).toISOString() < startOfDay) return false;
      if (!c.coins_awarded) return false;
      return eventId ? c.event_id === eventId : true;
    });

    let coins = 0;
    if (!alreadyRewardedToday) {
      coins = CHECK_IN_REWARD;

      const priorLedger = await svc.entities.RewardTransaction.filter(
        { user_id: user.id },
        '-created_date',
        1,
      );
      const priorBalance =
        priorLedger.length && typeof priorLedger[0].balance_after === 'number'
          ? priorLedger[0].balance_after
          : user.coin_balance || 0;
      const balanceAfter = priorBalance + coins;

      await svc.entities.RewardTransaction.create({
        user_id: user.id,
        delta: coins,
        reason: event ? `Check-in: ${event.title}` : `Check-in: ${venue.name}`,
        ref_type: 'checkin',
        ref_id: eventId || venueId,
        balance_after: balanceAfter,
      });
      await svc.entities.User.update(user.id, { coin_balance: balanceAfter });
    }

    const checkIn = await svc.entities.CheckIn.create({
      user_id: user.id,
      user_name: user.full_name || user.display_name || user.email,
      venue_id: venueId,
      venue_name: venue.name,
      event_id: eventId,
      verified: false,
      method: 'manual',
      coins_awarded: coins,
    });

    return Response.json({ check_in: checkIn, coins_awarded: coins });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
