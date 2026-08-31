// Shared business bootstrap for the VIBES Edge Functions (Phase 1 Step 14B).
//
// `public.businesses` has NO client INSERT policy (RLS 0017) and `business_members`
// INSERT needs an existing `business_owner`, so the first owner-membership is a
// chicken-and-egg that only the service role can break. `createVenue` (Step 7)
// solved this inline for venues; `createBusinessApplication` (Step 14B) needs the
// same "the caller owns exactly one business" bootstrap, so it lives here.
//
// `createVenue` is intentionally left as-is (not refactored onto this helper) —
// the two functions stay independent.
//
// Deno runtime. Never imported by the browser bundle.

import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';

/** A `businesses.business_type` value that looks like the `createVenue` bootstrap default. */
const BOOTSTRAP_BUSINESS_TYPES = new Set(['club', 'lounge', 'restaurant', 'bar']);

export interface BusinessBootstrap {
  legalName?: string | null;
  businessType?: string | null;
}

/**
 * Find the single business the caller owns (`business_members.role =
 * 'business_owner'`), or create `businesses` + the owner membership. Runs as the
 * service role (RLS bypassed) — the caller id is the VERIFIED token id, never a
 * client field.
 *
 * When an owned business already exists, `businesses.legal_name` /
 * `business_type` are overwritten ONLY when the incoming value is non-empty AND
 * the stored value is still the `createVenue` bootstrap default (Step 14B / D5) —
 * real business data is never clobbered.
 *
 * @returns `{ businessId, created }`
 */
export async function getOrCreateOwnedBusiness(
  admin: SupabaseClient,
  callerId: string,
  bootstrap: BusinessBootstrap = {},
): Promise<{ businessId: string; created: boolean }> {
  const legalName = typeof bootstrap.legalName === 'string' ? bootstrap.legalName.trim() : '';
  const businessType = typeof bootstrap.businessType === 'string' ? bootstrap.businessType.trim() : '';

  const { data: membership, error: mErr } = await admin
    .from('business_members')
    .select('business_id')
    .eq('user_id', callerId)
    .eq('role', 'business_owner')
    .limit(1)
    .maybeSingle();
  if (mErr) throw new Error(`business_members lookup: ${mErr.message}`);

  if (membership) {
    const businessId = membership.business_id as string;
    if (legalName || businessType) {
      const { data: biz } = await admin
        .from('businesses')
        .select('legal_name, business_type')
        .eq('id', businessId)
        .maybeSingle();
      const patch: Record<string, unknown> = {};
      // legal_name: overwrite when the stored value equals the current type
      // (the createVenue fallback is `legalName || name`, i.e. often the venue name),
      // OR is empty. Be conservative: only when it's clearly a bootstrap value.
      if (legalName && biz && (
        !biz.legal_name
        || biz.legal_name === biz.business_type
      )) {
        patch.legal_name = legalName;
      }
      if (businessType && biz && BOOTSTRAP_BUSINESS_TYPES.has(String(biz.business_type))
        && businessType !== biz.business_type) {
        patch.business_type = businessType;
      }
      if (Object.keys(patch).length) {
        await admin.from('businesses').update(patch).eq('id', businessId);
      }
    }
    return { businessId, created: false };
  }

  const { data: biz, error: bErr } = await admin
    .from('businesses')
    .insert({
      legal_name: legalName || 'Business',
      business_type: businessType || 'other',
    })
    .select('id')
    .single();
  if (bErr || !biz) throw new Error(`businesses insert: ${bErr?.message ?? 'no row'}`);
  const businessId = biz.id as string;

  const { error: bmErr } = await admin
    .from('business_members')
    .insert({ business_id: businessId, user_id: callerId, role: 'business_owner' });
  if (bmErr) {
    // roll back the orphan business so a retry is clean
    await admin.from('businesses').delete().eq('id', businessId);
    throw new Error(`business_members insert: ${bmErr.message}`);
  }

  return { businessId, created: true };
}
