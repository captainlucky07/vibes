// Phase 1 Step 7 — sanctioned server-side path for a user to create a venue
// under Supabase.
//
// Why a function: `public.venues.business_id` is NOT NULL and `public.businesses`
// has NO client INSERT policy (0017) — a client cannot bootstrap the business a
// venue must belong to. This function, as the service role, gets-or-creates a
// business owned by the verified caller, then inserts the venue. It mirrors the
// Base44 `Venue.create` contract (whitelisted descriptive fields) and adds the
// business/ownership bootstrap the Supabase schema requires.
//
// Protected columns (`verified`, `verification_type`, `featured`,
// `subscription_tier`, `business_id`, `owner_id`) are NEVER accepted from the
// client — they take their schema defaults / server control.
//
// Deno runtime. The service-role key never leaves this process.

import { json, preflight } from '../_shared/http.ts';
import { envReady, resolveCaller, serviceClient } from '../_shared/auth.ts';

// Base44 Venue whitelist (descriptive only). `logo_url` / `cover_url` are the
// app's field names; the columns are `logo_path` / `cover_path` (Storage paths).
const ALLOWED_FIELDS = new Set<string>([
  'name', 'type', 'city', 'address', 'lat', 'lng', 'timezone', 'description',
  'logo_url', 'cover_url', 'photos', 'music_genres', 'hours', 'phone', 'email',
  'social_links',
]);
const COLUMN_ALIAS: Record<string, string> = { logo_url: 'logo_path', cover_url: 'cover_path' };
const MEDIA_FIELDS = new Set<string>(['logo_url', 'cover_url']);

// A Supabase public object URL → its `bucket/path`; anything else (a legacy
// Base44 CDN URL, an external URL, an already-bare path) is unchanged. The DB
// stores the path, never a URL.
const PUBLIC_MARKER = '/storage/v1/object/public/';
function toStoragePath(v: unknown): unknown {
  if (typeof v !== 'string' || !v) return v;
  const i = v.indexOf(PUBLIC_MARKER);
  if (i === -1) return v;
  const rest = v.slice(i + PUBLIC_MARKER.length).split(/[?#]/)[0];
  try { return decodeURIComponent(rest); } catch { return rest; }
}

// enum public.venue_type
const VENUE_TYPES = new Set<string>(['club', 'lounge', 'restaurant', 'bar']);

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!envReady()) return json({ error: 'Server misconfigured' }, 500);

  try {
    // ---- 1. authenticate the caller (verified token only) ----------------
    const caller = await resolveCaller(req);
    if (!caller) return json({ error: 'Unauthorized' }, 401);

    // ---- 2. parse + whitelist -------------------------------------------
    const body = await req.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid payload' }, 400);
    }
    const b = body as Record<string, unknown>;

    const venue: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(b)) {
      if (!ALLOWED_FIELDS.has(k)) continue;
      if (k === 'photos') {
        venue.photos = Array.isArray(v) ? v.map(toStoragePath) : v;
      } else {
        venue[COLUMN_ALIAS[k] ?? k] = MEDIA_FIELDS.has(k) ? toStoragePath(v) : v;
      }
    }

    const name = typeof venue.name === 'string' ? venue.name.trim() : '';
    const city = typeof venue.city === 'string' ? venue.city.trim() : '';
    if (!name || !city) return json({ error: 'name and city are required' }, 400);

    venue.name = name;
    venue.city = city;
    venue.type = VENUE_TYPES.has(venue.type as string) ? venue.type : 'club';

    const admin = serviceClient();

    // ---- 3. get-or-create a business the caller owns --------------------
    let businessId: string | undefined;
    const { data: ownedMembership, error: mErr } = await admin
      .from('business_members')
      .select('business_id')
      .eq('user_id', caller.id)
      .eq('role', 'business_owner')
      .limit(1)
      .maybeSingle();
    if (mErr) {
      console.error('createVenue: membership lookup failed', mErr.message);
      return json({ error: 'Could not create venue' }, 500);
    }

    if (ownedMembership) {
      businessId = ownedMembership.business_id as string;
    } else {
      const legalName = (typeof b.business_name === 'string' && b.business_name.trim())
        ? b.business_name.trim()
        : name;
      const { data: biz, error: bErr } = await admin
        .from('businesses')
        .insert({ legal_name: legalName, business_type: venue.type })
        .select('id')
        .single();
      if (bErr || !biz) {
        console.error('createVenue: business insert failed', bErr?.message);
        return json({ error: 'Could not create venue' }, 500);
      }
      businessId = biz.id as string;

      const { error: bmErr } = await admin
        .from('business_members')
        .insert({ business_id: businessId, user_id: caller.id, role: 'business_owner' });
      if (bmErr) {
        console.error('createVenue: membership insert failed', bmErr.message);
        return json({ error: 'Could not create venue' }, 500);
      }
    }

    // ---- 4. insert the venue (protected cols take their defaults) -------
    const { data: created, error: vErr } = await admin
      .from('venues')
      .insert({ ...venue, business_id: businessId })
      .select('*')
      .single();
    if (vErr || !created) {
      console.error('createVenue: venue insert failed', vErr?.message);
      return json({ error: 'Could not create venue' }, 500);
    }

    return json({ venue: created });
  } catch (e) {
    console.error('createVenue: unhandled', e instanceof Error ? e.message : e);
    return json({ error: 'Internal error' }, 500);
  }
});
