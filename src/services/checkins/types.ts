/**
 * Check-ins. Reads are Base44 `CheckIn` pass-through. Writes are server-only:
 * the client never inserts a `check_ins` row — it calls `checkIn()` which
 * invokes the `awardCheckInCoins` Edge Function (Phase 1 Step 12; mirrors
 * `functions/awardCheckInCoins.js`). That function owns validation, the
 * append-only reward ledger and the coin balance.
 *
 * `public.check_ins` (0010) keeps the same denormalised fields Base44 has
 * (`user_name`, `venue_name`), so a read needs no join. `created_at` →
 * `created_date`. `checkin_local_day` is filled by a BEFORE-INSERT trigger from
 * the venue's timezone and backs the `check_ins_one_reward_per_day` partial
 * unique index — the replay / one-reward-per-venue-per-day guard.
 *
 * RLS (0017): `check_ins_select using (true)`; `check_ins_delete` own/admin;
 * **no INSERT / UPDATE policy** — only the service role (the Edge Function)
 * writes a check-in.
 */
export interface CheckIn {
  id: string;
  user_id?: string;
  user_name?: string;
  venue_id?: string;
  venue_name?: string;
  event_id?: string;
  verified?: boolean;
  method?: string;
  lat?: number;
  lng?: number;
  coins_awarded?: number;
  /** Base44 emits `created_date`; the column is `created_at` */
  created_date?: string;
  created_at?: string;
  [k: string]: unknown;
}

export interface CheckInResult {
  check_in?: CheckIn;
  coins_awarded?: number;
}

/** `public.checkin_method`. Base44's `CheckIn.method` enum is the same set. */
export const CHECKIN_METHODS = ['qr', 'geo', 'manual'] as const;
