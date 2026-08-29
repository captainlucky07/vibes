/**
 * Follows. Step 3: Base44 `Follow` pass-through (`follower_id`, `target_type`,
 * `target_id`). The Supabase schema splits `target_id` into typed FK columns —
 * mapped in follows/supabase.ts at cutover.
 */
export interface Follow {
  id: string;
  follower_id?: string;
  target_type?: string;
  target_id?: string;
  created_date?: string;
  [k: string]: unknown;
}
