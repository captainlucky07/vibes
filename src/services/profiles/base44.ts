import { table, invokeFn } from '../_base44';
import type { ListParams } from '../_shared';
import type { Profile, UserStatus } from './types';

const Users = table<Profile>('User');

/**
 * Edit your own profile. The server (functions/updateMyProfile.js) whitelists
 * fields — role / status / coin_balance are never writable from the client.
 */
export async function updateMyProfile(patch: Record<string, unknown>): Promise<Profile> {
  const data = await invokeFn<{ user: Profile }>('updateMyProfile', patch);
  return data.user;
}

/** Admin-only: suspend / reactivate a user (functions/adminSetUserStatus.js). */
export async function adminSetUserStatus(userId: string, status: UserStatus): Promise<Profile> {
  const data = await invokeFn<{ user: Profile }>('adminSetUserStatus', { user_id: userId, status });
  return data.user;
}

/** Self-service account deactivation (functions/deactivateMyAccount.js). */
export async function deactivateMyAccount(reason?: string): Promise<Profile> {
  const data = await invokeFn<{ user: Profile }>('deactivateMyAccount', { reason: reason || '' });
  return data.user;
}

/** Admin user directory. */
export const listUsers = (params: ListParams = {}): Promise<Profile[]> => Users.list(params);
