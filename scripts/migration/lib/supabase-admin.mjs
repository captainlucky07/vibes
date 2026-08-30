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

/** Page through every auth user. */
async function pageAllAuthUsers(admin) {
  const all = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    all.push(...data.users);
    if (data.users.length < 1000) break;
  }
  return all;
}

/** Every auth user, as a Map keyed by lower-cased email. */
export async function listAllAuthUsers(admin) {
  const byEmail = new Map();
  for (const u of await pageAllAuthUsers(admin)) {
    if (u.email) byEmail.set(u.email.toLowerCase(), u);
  }
  return byEmail;
}

/**
 * Resolve a Base44 legacy id → Supabase auth id. Step 5 preserved the Base44
 * UUID as the auth id where possible and always stored the original in
 * `app_metadata.legacy_base44_id`. This Map is keyed by BOTH so a caller can
 * look up by whichever id an export row carries.
 * @returns {Map<string,string>}  legacyId | authId (lower-cased)  →  authId
 */
export async function listAuthIdIndex(admin) {
  const index = new Map();
  for (const u of await pageAllAuthUsers(admin)) {
    index.set(u.id.toLowerCase(), u.id);
    const legacy = u.app_metadata?.legacy_base44_id;
    if (typeof legacy === 'string' && legacy) index.set(legacy.toLowerCase(), u.id);
  }
  return index;
}
