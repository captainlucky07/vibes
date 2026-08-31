// Phase 1 Step 9 — the artist side of an event-lineup booking.
//
// `public.event_artists` UPDATE is `requested_by = auth.uid() OR is_admin()`
// (RLS 0017) — i.e. only the promoter / venue that CREATED the row, or an admin.
// The artist named on the row is not `requested_by`, so they cannot confirm or
// decline via a direct client write. This function does it for them: it verifies
// the caller from the bearer token, confirms the caller OWNS the referenced
// artist profile (or is an admin), then updates the row as the service role.
//
// Mirrors `functions/respondEventArtist.js` (Base44): same input
// (`{ event_artist_id, action: 'confirm' | 'decline' }`), same authorization
// rule, same `status` → 'confirmed' / 'declined' + `responded_at = now()`.
//
// Deno runtime. The service-role key never leaves this process.

import { json, preflight } from '../_shared/http.ts';
import { envReady, resolveCaller, serviceClient } from '../_shared/auth.ts';

const ACTIONS = new Set(['confirm', 'decline']);
// public.ea_status
const NEXT: Record<string, string> = { confirm: 'confirmed', decline: 'declined' };

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!envReady()) return json({ error: 'Server misconfigured' }, 500);

  try {
    // ---- 1. authenticate the caller (verified token only) ----------------
    const caller = await resolveCaller(req);
    if (!caller) return json({ error: 'Unauthorized' }, 401);

    // ---- 2. parse + validate -------------------------------------------
    const body = await req.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid payload' }, 400);
    }
    const b = body as Record<string, unknown>;
    const eventArtistId = typeof b.event_artist_id === 'string' ? b.event_artist_id : '';
    const action = typeof b.action === 'string' ? b.action : '';
    if (!eventArtistId || !ACTIONS.has(action)) return json({ error: 'Invalid request' }, 400);

    const admin = serviceClient();

    // ---- 3. load the lineup row ---------------------------------------
    const { data: link, error: lErr } = await admin
      .from('event_artists')
      .select('id, artist_id')
      .eq('id', eventArtistId)
      .maybeSingle();
    if (lErr) {
      console.error('respondEventArtist: link lookup failed', lErr.message);
      return json({ error: 'Could not respond to this booking' }, 500);
    }
    if (!link) return json({ error: 'Booking not found' }, 404);

    // ---- 4. authorize: admin, or the caller owns the referenced artist --
    // `caller.id` is from the verified JWT — a client-supplied id is ignored.
    let authorized = false;
    const { data: adminRole } = await admin
      .from('user_roles').select('user_id')
      .eq('user_id', caller.id).eq('role', 'admin').maybeSingle();
    if (adminRole) authorized = true;

    if (!authorized) {
      const { data: artist } = await admin
        .from('artists').select('user_id').eq('id', link.artist_id).maybeSingle();
      authorized = Boolean(artist && artist.user_id === caller.id);
    }
    if (!authorized) return json({ error: 'Not authorized for this booking' }, 403);

    // ---- 5. update as the service role -------------------------------
    const { data: updated, error: uErr } = await admin
      .from('event_artists')
      .update({ status: NEXT[action], responded_at: new Date().toISOString() })
      .eq('id', eventArtistId)
      .select('*, artists(stage_name)')
      .single();
    if (uErr || !updated) {
      console.error('respondEventArtist: update failed', uErr?.message);
      return json({ error: 'Could not respond to this booking' }, 500);
    }

    return json({ event_artist: updated });
  } catch (e) {
    console.error('respondEventArtist: unhandled', e instanceof Error ? e.message : e);
    return json({ error: 'Internal error' }, 500);
  }
});
