/**
 * Lazy singleton Supabase browser client. Mirror of `_base44.ts` for the other
 * side of the seam.
 *
 * Phase 1 Step 4: only `services/auth/supabase.ts` uses this, and only when
 * `VITE_BACKEND_auth=supabase` (staging). In production the flag is unset, this
 * module is never imported at runtime, and the env vars can be absent.
 *
 * The anon key is designed to be public — RLS is the gate. Never put the service
 * role key in a `VITE_` var; server-only work (Edge Functions / the Node
 * service) gets its own client.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cached: SupabaseClient | null = null;

function env(): Record<string, string | undefined> {
  // Vite bundle: import.meta.env. Node / vitest: process.env fallback.
  let out: Record<string, string | undefined> = {};
  try {
    out = { ...((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {}) };
  } catch {
    /* import.meta.env unavailable */
  }
  try {
    const penv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
      .process?.env;
    if (penv) {
      for (const k of ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY']) {
        if (out[k] == null && penv[k] != null) out[k] = penv[k];
      }
    }
  } catch {
    /* no process */
  }
  return out;
}

/** True when `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` are both present. */
export function supabaseConfigured(): boolean {
  const e = env();
  return Boolean(e.VITE_SUPABASE_URL && e.VITE_SUPABASE_ANON_KEY);
}

/**
 * The shared browser client. Sessions persist to localStorage and refresh
 * automatically; OAuth / recovery tokens in the URL are detected and consumed.
 * Throws a clear error if the env vars are missing (should only happen if a
 * `VITE_BACKEND_*` flag points at Supabase in an environment that isn't set up
 * for it).
 */
export function getSupabase(): SupabaseClient {
  if (cached) return cached;
  const e = env();
  const url = e.VITE_SUPABASE_URL;
  const anonKey = e.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      'Supabase client requested but VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are not set. ' +
        'A VITE_BACKEND_<domain>=supabase flag is active in an environment that is not ' +
        'configured for Supabase. Unset the flag or provide the env vars.',
    );
  }
  cached = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
      storageKey: 'vibes-auth',
    },
  });
  return cached;
}

/** Test-only: drop the cached client so a test can point at a different URL. */
export function __resetSupabaseClient(): void {
  cached = null;
}
