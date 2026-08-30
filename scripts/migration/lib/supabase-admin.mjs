/**
 * Server-side Supabase admin client (service role). Node only. The service role
 * key never leaves this process and is never written anywhere.
 */
import { createClient } from '@supabase/supabase-js';

export function adminClient(url, serviceRoleKey) {
  if (!url || !serviceRoleKey) throw new Error('adminClient: url + serviceRoleKey required');
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/** Page through every auth user, returned as a Map keyed by lower-cased email. */
export async function listAllAuthUsers(admin) {
  const byEmail = new Map();
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    for (const u of data.users) if (u.email) byEmail.set(u.email.toLowerCase(), u);
    if (data.users.length < 1000) break;
  }
  return byEmail;
}
