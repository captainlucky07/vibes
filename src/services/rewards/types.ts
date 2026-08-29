/**
 * Vibe-coin ledger — READ ONLY for clients. Step 3: Base44 `RewardTransaction`
 * pass-through. The Supabase target is the append-only `reward_ledger` table
 * (no client insert/update/delete policy).
 */
export interface RewardTransaction {
  id: string;
  user_id?: string;
  amount?: number;
  delta?: number;
  reason?: string;
  balance_after?: number;
  created_date?: string;
  [k: string]: unknown;
}
