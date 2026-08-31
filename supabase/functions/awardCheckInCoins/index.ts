// Phase 1 Step 12 — the ONLY sanctioned path for creating a check-in and
// awarding Vibe Coins under Supabase. Mirrors `functions/awardCheckInCoins.js`
// (Base44): same input (`{ venue_id, event_id? }`), same validation, same
// `CHECK_IN_REWARD`, same "always create the check-in, award coins only once
// per venue per local day", same `{ check_in, coins_awarded }` response.
//
// WHY A FUNCTION
//   - `public.check_ins` has NO client INSERT/UPDATE policy (RLS 0017).
//   - `public.reward_ledger` has NO client write policy and is append-only
//     (guard_ledger_immutable, 0015) — it rejects UPDATE/DELETE even for the
//     service role.
//   - `profiles.coin_balance` is server-controlled (guard_profiles, 0015).
//   So the browser can never write a check-in, a ledger row, or the balance.
//
// SECURITY
//   - The caller is the VERIFIED bearer token only. A client-supplied user_id
//     is never read.
//   - The service-role client is constructed ONLY here and never returned.
//   - Errors to the client are generic; internal detail is logged, not sent.
//
// IDEMPOTENCY / REPLAY
//   - `check_ins_one_reward_per_day` (partial unique index on
//     (user_id, venue_id, checkin_local_day) WHERE coins_awarded > 0) is the
//     guard. A replay / concurrent duplicate simply gets a non-rewarding
//     check-in (`coins_awarded = 0`) and no ledger row.
//
// BALANCE
//   - The reward ledger is the source of truth. After a reward the mirror
//     `profiles.coin_balance` is recomputed from `sum(reward_ledger.delta)` —
//     authoritative even under concurrent cross-venue check-ins.
//
// Deno runtime. The service-role key never leaves this process.

import { json, preflight } from '../_shared/http.ts';
import { envReady, resolveCaller, serviceClient } from '../_shared/auth.ts';

// Identical to CHECK_IN_REWARD in functions/awardCheckInCoins.js.
const CHECK_IN_REWARD = 10;

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!envReady()) return json({ error: 'Server misconfigured' }, 500);

  try {
    // ---- 1. authenticate the caller (verified token only) ----------------
    const caller = await resolveCaller(req);
    if (!caller) return json({ error: 'Unauthorized' }, 401);

    const admin = serviceClient();

    // ---- 2. caller must be an active account ---------------------------
    const { data: profile, error: pErr } = await admin
      .from('profiles').select('status, display_name').eq('id', caller.id).maybeSingle();
    if (pErr) {
      console.error('awardCheckInCoins: profile lookup failed', pErr.message);
      return json({ error: 'Could not check in' }, 500);
    }
    if (!profile) return json({ error: 'Unauthorized' }, 401);
    if (profile.status && profile.status !== 'active') {
      return json({ error: 'Account is not active' }, 403);
    }

    // ---- 3. parse + validate the request -----------------------------
    const body = await req.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid payload' }, 400);
    }
    const b = body as Record<string, unknown>;
    const venueId = typeof b.venue_id === 'string' ? b.venue_id.trim() : '';
    const eventId = typeof b.event_id === 'string' && b.event_id.trim() ? b.event_id.trim() : null;
    if (!venueId) return json({ error: 'venue_id required' }, 400);

    // ---- 4. validate the venue (and the event belongs to it) --------
    const { data: venue, error: vErr } = await admin
      .from('venues').select('id, name').eq('id', venueId).maybeSingle();
    if (vErr) {
      console.error('awardCheckInCoins: venue lookup failed', vErr.message);
      return json({ error: 'Could not check in' }, 500);
    }
    if (!venue) return json({ error: 'Venue not found' }, 404);

    if (eventId) {
      const { data: ev } = await admin
        .from('events').select('id, venue_id').eq('id', eventId).maybeSingle();
      if (!ev || String(ev.venue_id) !== String(venueId)) {
        return json({ error: 'Event does not belong to this venue' }, 400);
      }
    }

    const userName = (profile.display_name as string | undefined) ?? caller.email ?? null;
    const baseRow: Record<string, unknown> = {
      user_id: caller.id, // from the verified JWT — a client value is never used
      user_name: userName,
      venue_id: venueId,
      venue_name: venue.name,
      event_id: eventId,
      verified: false,
      method: 'manual',
    };

    // ---- 5. try the reward-bearing check-in --------------------------
    // The partial unique index rejects a second reward-bearing check-in for the
    // same (user, venue, local day). On that rejection we fall back to a
    // recorded-but-non-rewarding check-in.
    const rewardTry = await admin
      .from('check_ins').insert({ ...baseRow, coins_awarded: CHECK_IN_REWARD })
      .select('*').single();

    if (rewardTry.error) {
      const isDup = rewardTry.error.code === '23505'
        || /duplicate key value|unique/i.test(rewardTry.error.message ?? '');
      if (!isDup) {
        console.error('awardCheckInCoins: check-in insert failed', rewardTry.error.message);
        return json({ error: 'Could not check in' }, 500);
      }
      const plain = await admin
        .from('check_ins').insert({ ...baseRow, coins_awarded: 0 })
        .select('*').single();
      if (plain.error || !plain.data) {
        console.error('awardCheckInCoins: plain check-in insert failed', plain.error?.message);
        return json({ error: 'Could not check in' }, 500);
      }
      return json({ check_in: plain.data, coins_awarded: 0 });
    }

    const checkIn = rewardTry.data;

    // ---- 6. write the ledger row + recompute the mirror -------------
    const { data: pre } = await admin
      .from('reward_ledger').select('delta').eq('user_id', caller.id);
    const priorBalance = (pre ?? []).reduce((s, r) => s + Number(r.delta ?? 0), 0);

    const ledgerIns = await admin.from('reward_ledger').insert({
      user_id: caller.id,
      delta: CHECK_IN_REWARD,
      reason: 'check_in',
      ref_type: 'checkin',
      ref_id: venueId,
      balance_after: priorBalance + CHECK_IN_REWARD,
    });

    if (ledgerIns.error) {
      // Compensate: the check-in exists but the reward did not land. Zero it so
      // the daily-unique index frees up and the balance is never overstated.
      await admin.from('check_ins').update({ coins_awarded: 0 }).eq('id', checkIn.id);
      console.error('awardCheckInCoins: ledger insert failed', ledgerIns.error.message);
      return json({ error: 'Could not complete check-in' }, 500);
    }

    // Authoritative: coin_balance = sum(delta) over the whole ledger. Under two
    // concurrent cross-venue check-ins the last writer sets the correct total.
    const { data: post } = await admin
      .from('reward_ledger').select('delta').eq('user_id', caller.id);
    const total = (post ?? []).reduce((s, r) => s + Number(r.delta ?? 0), 0);
    const { error: balErr } = await admin
      .from('profiles').update({ coin_balance: total }).eq('id', caller.id);
    if (balErr) {
      // The ledger (source of truth) is correct; only the mirror lagged. Log it.
      console.error('awardCheckInCoins: coin_balance recompute failed', balErr.message);
    }

    return json({ check_in: checkIn, coins_awarded: CHECK_IN_REWARD });
  } catch (e) {
    console.error('awardCheckInCoins: unhandled', e instanceof Error ? e.message : e);
    return json({ error: 'Internal error' }, 500);
  }
});
