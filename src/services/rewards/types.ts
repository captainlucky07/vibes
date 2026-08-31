/**
 * Vibe-coin ledger — READ ONLY for clients. The Supabase target is the
 * append-only `public.reward_ledger` (0010): no client insert/update/delete
 * policy, plus a `guard_ledger_immutable` trigger (0015) that rejects
 * UPDATE/DELETE for everyone including the service role. The balance is derived
 * from this table; `profiles.coin_balance` is a mirror.
 *
 * Field mapping (`rewards/supabase.ts`, Phase 1 Step 12):
 *   - `delta` / `balance_after` / `ref_type` / `ref_id` → 1:1
 *   - `created_at` → `created_date`
 *   - **`reason`**: Base44 stored a free-text reason ("Check-in: Skyline");
 *     `public.reward_reason` is an enum (`check_in` | `referral` | `adjustment`
 *     | `promo`). The provider surfaces `reason` as a human label derived from
 *     the enum (+ `ref_type` for the opening balance). The raw enum is kept as
 *     `reason_code` for anything that needs it.
 */
export interface RewardTransaction {
  id: string;
  user_id?: string;
  /** the ledger movement (Base44 field) */
  delta?: number;
  /** legacy alias — unused by the UI */
  amount?: number;
  /** human label derived from `reason_code` (+ ref_type) */
  reason?: string;
  /** the raw `public.reward_reason` enum value */
  reason_code?: string;
  ref_type?: string;
  ref_id?: string;
  balance_after?: number;
  /** Base44 emits `created_date`; the column is `created_at` */
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

/** `public.reward_reason`. Base44 used free-text; these are the coarse categories. */
export const REWARD_REASONS = ['check_in', 'referral', 'adjustment', 'promo'] as const;
