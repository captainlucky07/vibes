/**
 * Profiles domain — the app-facing user record + the sanctioned self/admin
 * mutations (all server-whitelisted Base44 functions; role / status /
 * coin_balance are never client-writable).
 */
export interface Profile {
  id: string;
  display_name?: string;
  username?: string;
  city?: string;
  primary_role?: string;
  status?: string;
  coin_balance?: number;
  created_date?: string;
  [k: string]: unknown;
}

export type UserStatus = 'active' | 'suspended' | 'banned' | 'deactivated' | string;
