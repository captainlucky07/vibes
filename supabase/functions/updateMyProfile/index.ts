// Phase 1 Step 6b — sanctioned server-side path for a user to edit their OWN
// profile under Supabase. Mirrors `functions/updateMyProfile.js` (Base44) exactly:
// same field whitelist, same `primary_role` validation, same "no permitted
// fields" → 400, same `{ user }` response shape.
//
// Why a function: `public.profiles` UPDATE is admin-only (RLS 0017) and
// `guard_profiles` (0015) blocks status / coin_balance / is_verified. The client
// therefore cannot self-write those. This function writes only the whitelisted
// descriptive fields, via the service role, to the CALLER's own row.
//
// Deno runtime. The service-role key never leaves this process.

import { json, preflight } from '../_shared/http.ts';
import { envReady, resolveCaller, serviceClient } from '../_shared/auth.ts';

// Identical to ALLOWED_FIELDS in functions/updateMyProfile.js.
const ALLOWED_FIELDS = new Set<string>([
  'display_name',
  'username',
  'phone',
  'date_of_birth',
  'city',
  'bio',
  'avatar_url',
  'music_tastes',
  'nightlife_interests',
  'budget_preference',
  'lat',
  'lng',
  'primary_role',
]);

// Identical to ALLOWED_PRIMARY_ROLE in functions/updateMyProfile.js
// (the profiles CHECK constraint has no 'admin').
const ALLOWED_PRIMARY_ROLE = new Set<string>([
  'user',
  'business',
  'dj',
  'promoter',
  'staff',
]);

// The app / Base44 contract field is `avatar_url`; the Supabase column is
// `avatar_path` (a Storage path since Step 13). Translate on write only.
const COLUMN_ALIAS: Record<string, string> = { avatar_url: 'avatar_path' };
const MEDIA_FIELDS = new Set<string>(['avatar_url']);

// A Supabase public object URL → its `bucket/path`; anything else (a legacy
// Base44 CDN URL, an external URL, an already-bare path) is returned unchanged.
// The DB stores the path, never a URL.
const PUBLIC_MARKER = '/storage/v1/object/public/';
function toStoragePath(v: unknown): unknown {
  if (typeof v !== 'string' || !v) return v;
  const i = v.indexOf(PUBLIC_MARKER);
  if (i === -1) return v;
  const rest = v.slice(i + PUBLIC_MARKER.length).split(/[?#]/)[0];
  try { return decodeURIComponent(rest); } catch { return rest; }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!envReady()) return json({ error: 'Server misconfigured' }, 500);

  try {
    // ---- 1. authenticate the caller (verified token only) ----------------
    const caller = await resolveCaller(req);
    if (!caller) return json({ error: 'Unauthorized' }, 401);

    // ---- 2. parse + whitelist the patch --------------------------------
    const body = await req.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid payload' }, 400);
    }

    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (!ALLOWED_FIELDS.has(k)) continue;
      if (k === 'primary_role' && !ALLOWED_PRIMARY_ROLE.has(v as string)) continue;
      patch[COLUMN_ALIAS[k] ?? k] = MEDIA_FIELDS.has(k) ? toStoragePath(v) : v;
    }

    if (Object.keys(patch).length === 0) {
      return json({ error: 'No permitted fields to update' }, 400);
    }

    // ---- 3. write via the service role, ONLY the caller's own row ------
    // `caller.id` comes from the verified JWT — a client-supplied id is ignored.
    const admin = serviceClient();
    const { data, error } = await admin
      .from('profiles')
      .update(patch)
      .eq('id', caller.id)
      .select('*, user_roles!user_id(role)')
      .single();

    if (error) {
      console.error('updateMyProfile: write failed', error.message);
      return json({ error: 'Could not update profile' }, 500);
    }

    return json({ user: data });
  } catch (e) {
    // Never leak a stack trace / internal detail to the client.
    console.error('updateMyProfile: unhandled', e instanceof Error ? e.message : e);
    return json({ error: 'Internal error' }, 500);
  }
});
