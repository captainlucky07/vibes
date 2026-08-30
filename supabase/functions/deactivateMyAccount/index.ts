// Phase 1 Step 6b — self-service account deactivation under Supabase. Mirrors
// `functions/deactivateMyAccount.js` (Base44) exactly: soft deactivation (hide +
// block), `reason` trimmed to 500 chars, `{ user }` response shape.
//
// Why a function: `guard_profiles` (migration 0015) blocks a `status` change from
// any non-privileged writer, and `profiles` UPDATE is admin-only (0017). This is
// the sanctioned server-side path. Full account deletion is later, legally-scoped
// work.
//
// Deno runtime. The service-role key never leaves this process.

import { json, preflight } from '../_shared/http.ts';
import { envReady, resolveCaller, serviceClient } from '../_shared/auth.ts';

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!envReady()) return json({ error: 'Server misconfigured' }, 500);

  try {
    // ---- authenticate the caller (verified token only) -----------------
    const caller = await resolveCaller(req);
    if (!caller) return json({ error: 'Unauthorized' }, 401);

    // ---- reason (optional, capped) — matches the Base44 function -------
    const body = await req.json().catch(() => ({}));
    const rawReason = (body as Record<string, unknown>)?.reason;
    const reason = typeof rawReason === 'string' ? rawReason.slice(0, 500) : '';

    // ---- soft-deactivate ONLY the caller's own row --------------------
    // `caller.id` is from the verified JWT; any client-supplied id is ignored.
    const admin = serviceClient();
    const { data, error } = await admin
      .from('profiles')
      .update({ status: 'deactivated', deactivation_reason: reason })
      .eq('id', caller.id)
      .select('*, user_roles!user_id(role)')
      .single();

    if (error) {
      console.error('deactivateMyAccount: write failed', error.message);
      return json({ error: 'Could not deactivate account' }, 500);
    }

    return json({ user: data });
  } catch (e) {
    console.error('deactivateMyAccount: unhandled', e instanceof Error ? e.message : e);
    return json({ error: 'Internal error' }, 500);
  }
});
