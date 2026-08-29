import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';

// The artist named on an EventArtist row confirms or declines the booking.
// EventArtist.update RLS only allows the row's creator (the promoter/venue that
// requested) or an admin, so the artist side must go through this function,
// which verifies the caller owns the Artist profile referenced by the row.

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const { event_artist_id, action } = body;
    if (!event_artist_id || !['confirm', 'decline'].includes(action)) {
      return Response.json({ error: 'Invalid request' }, { status: 400 });
    }

    const svc = base44.asServiceRole;
    const link = await svc.entities.EventArtist.get(event_artist_id).catch(() => null);
    if (!link) return Response.json({ error: 'Booking not found' }, { status: 404 });

    let authorized = user.role === 'admin';
    if (!authorized) {
      const artists = await svc.entities.Artist.filter({ user_id: user.id }, '-created_date', 5);
      authorized = artists.some((a) => a.id === link.artist_id);
    }
    if (!authorized) {
      return Response.json({ error: 'Not authorized for this booking' }, { status: 403 });
    }

    const updated = await svc.entities.EventArtist.update(event_artist_id, {
      status: action === 'confirm' ? 'confirmed' : 'declined',
      responded_at: new Date().toISOString(),
    });
    return Response.json({ event_artist: updated });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
