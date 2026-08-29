import { base44 } from '@/api/base44Client';

// Sanctioned client entry point for editing your own profile. The server
// (functions/updateMyProfile.js) whitelists fields; role / status / coin_balance
// are never writable from the client.
export async function updateMyProfile(patch) {
  const res = await base44.functions.invoke('updateMyProfile', patch);
  if (res?.data?.error) throw new Error(res.data.error);
  return res?.data?.user;
}

// Admin-only: suspend / reactivate a user (functions/adminSetUserStatus.js).
export async function adminSetUserStatus(userId, status) {
  const res = await base44.functions.invoke('adminSetUserStatus', { user_id: userId, status });
  if (res?.data?.error) throw new Error(res.data.error);
  return res?.data?.user;
}

// Self-service account deactivation (functions/deactivateMyAccount.js).
export async function deactivateMyAccount(reason) {
  const res = await base44.functions.invoke('deactivateMyAccount', { reason: reason || '' });
  if (res?.data?.error) throw new Error(res.data.error);
  return res?.data?.user;
}
