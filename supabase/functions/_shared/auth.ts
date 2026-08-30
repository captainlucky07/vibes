// Caller identity + service-role access for the VIBES Edge Functions
// (Phase 1 Step 6b). Deno runtime — never imported by the browser bundle.
//
// SECURITY MODEL
//   - The caller is identified ONLY from the verified Supabase bearer token.
//     A client-supplied user id is never treated as authority.
//   - The service-role key exists ONLY here, in the Edge Function server
//     environment (injected by the platform / local edge runtime). It is never
//     returned, logged, or exposed to a client.
//   - `public.profiles` UPDATE stays admin-only at the RLS layer (migration
//     0017) and `guard_profiles` (0015) is unchanged. These functions are the
//     sanctioned server-side write path — the same role Base44's
//     `functions/updateMyProfile.js` / `functions/deactivateMyAccount.js` play.

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

export function envReady(): boolean {
  return Boolean(SUPABASE_URL && ANON_KEY && SERVICE_ROLE_KEY);
}

export interface Caller {
  id: string;
  email?: string;
}

/**
 * Resolve the authenticated caller from the `Authorization: Bearer <jwt>` header.
 * Returns null for a missing / invalid / anon-only token (→ the function should
 * answer 401). GoTrue verifies the token cryptographically.
 */
export async function resolveCaller(req: Request): Promise<Caller | null> {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;

  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user?.id) return null;
  return { id: data.user.id, email: data.user.email ?? undefined };
}

/**
 * Service-role client — bypasses RLS. Only ever constructed inside an Edge
 * Function. NEVER hand this, or `SERVICE_ROLE_KEY`, to a client.
 */
export function serviceClient(): SupabaseClient {
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
