/**
 * Supabase provider for the Rewards domain (Phase 1 Step 12). Selected only
 * when `VITE_BACKEND_rewards=supabase` (staging). Production keeps the flag
 * unset and stays on Base44; `rewards/base44.ts` is unchanged.
 *
 * READ ONLY. `reward_ledger_select` (0017) is `user_id = auth.uid() OR
 * is_admin()`, so a user only ever sees their own ledger. There is no write
 * path here — the ledger is append-only and only the `awardCheckInCoins` Edge
 * Function (service role) inserts rows.
 *
 * `reason` is a `public.reward_reason` enum; the provider turns it into the
 * human label the Base44 UI showed. The raw enum stays on `reason_code`.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import type { RewardTransaction } from './types';

const REASON_LABEL: Record<string, string> = {
  check_in: 'Check-in reward',
  referral: 'Referral bonus',
  adjustment: 'Balance adjustment',
  promo: 'Promotional reward',
};

/** Row → the Base44 `RewardTransaction` shape components read. */
function toReward(row: Record<string, unknown> | null): RewardTransaction {
  const r = row ?? {};
  const code = r.reason as string | undefined;
  const label = code === 'adjustment' && r.ref_type === 'migration:opening_balance'
    ? 'Opening balance'
    : (REASON_LABEL[code ?? ''] ?? (typeof r.reason === 'string' ? r.reason : 'Coin activity'));
  return {
    ...r,
    id: String(r.id ?? ''),
    reason: label,
    reason_code: code,
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  } as RewardTransaction;
}

export async function listRewardTransactions(params: ListParams = {}): Promise<RewardTransaction[]> {
  const { where = {}, sort, limit } = params;
  let q = getSupabase().from('reward_ledger').select('*');

  for (const [k, v] of Object.entries(where as Record<string, unknown>)) {
    if (k === 'created_date') continue;
    q = q.eq(k, v as never);
  }
  if (sort) {
    const desc = sort.startsWith('-');
    const raw = desc ? sort.slice(1) : sort;
    q = q.order(raw === 'created_date' ? 'created_at' : raw, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toReward);
}
