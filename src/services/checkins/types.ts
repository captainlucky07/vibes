/**
 * Check-ins. Reads are Base44 `CheckIn` pass-through. Writes are server-only:
 * the client never inserts a CheckIn row — it calls `checkIn()` which invokes
 * functions/awardCheckInCoins.js (that function owns validation, the reward
 * ledger and the balance).
 */
export interface CheckIn {
  id: string;
  user_id?: string;
  venue_id?: string;
  event_id?: string;
  coins_awarded?: number;
  created_date?: string;
  [k: string]: unknown;
}

export interface CheckInResult {
  check_in?: CheckIn;
  coins_awarded?: number;
}
