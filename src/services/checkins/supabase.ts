/**
 * Supabase provider for the Check-ins domain (Phase 1 Step 12). Selected only
 * when `VITE_BACKEND_checkins=supabase` (staging). Production keeps the flag
 * unset and stays on Base44; `checkins/base44.ts` is unchanged.
 *
 * READS are direct: `check_ins_select` is `using (true)` and the row already
 * carries `user_name` / `venue_name`, so no join is needed.
 *
 * WRITES are NOT done here. The check_ins table has no client INSERT policy
 * (0017), and a coin award must be atomic with the check-in and the append-only
 * reward ledger. `checkIn()` invokes the `awardCheckInCoins` Edge Function, which:
 *   - identifies the caller from the verified bearer token (never a client id);
 *   - validates the venue (and that the event belongs to it);
 *   - writes the check-in + the ledger row as the service role;
 *   - relies on `check_ins_one_reward_per_day` (partial unique index) for
 *     replay / one-reward-per-venue-per-day — a duplicate simply yields a
 *     non-rewarding check-in (`coins_awarded = 0`);
 *   - recomputes the cached balance from the sum of ledger deltas — the ledger
 *     is the source of truth, the balance is only its mirror.
 * The browser is never trusted to say "give me N coins".
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import type { CheckIn, CheckInResult } from './types';

/** Row → the Base44 `CheckIn` shape components read. */
function toCheckIn(row: Record<string, unknown> | null): CheckIn {
  const r = row ?? {};
  return {
    ...r,
    id: String(r.id ?? ''),
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  } as CheckIn;
}

export async function listCheckIns(params: ListParams = {}): Promise<CheckIn[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('check_ins').select('*');

  for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
    if (k === 'created_date') continue;
    q = q.eq(k, v as never); // user_id / venue_id / event_id are real columns
  }
  if (sort) {
    const desc = sort.startsWith('-');
    const raw = desc ? sort.slice(1) : sort;
    q = q.order(raw === 'created_date' ? 'created_at' : raw, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toCheckIn);
}

/**
 * Request a check-in. The `awardCheckInCoins` Edge Function validates and (if
 * eligible) awards coins atomically. Returns `{ check_in, coins_awarded }`;
 * throws with a readable message on error.
 */
export async function checkIn(args: { venueId: string; eventId?: string }): Promise<CheckInResult> {
  const { data: res, error } = await getSupabase()
    .functions.invoke<{ check_in?: unknown; coins_awarded?: number; error?: string }>(
      'awardCheckInCoins',
      { body: { venue_id: args.venueId, event_id: args.eventId || undefined } },
    );

  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.json();
        if (parsed && typeof parsed.error === 'string') message = parsed.error;
      } catch { /* keep transport message */ }
    }
    throw new Error(message);
  }
  if (res && typeof res.error === 'string') throw new Error(res.error);
  if (!res || !res.check_in) throw new Error('checkIn: unexpected response');

  return {
    check_in: toCheckIn(res.check_in as Record<string, unknown>),
    coins_awarded: typeof res.coins_awarded === 'number' ? res.coins_awarded : 0,
  };
}
