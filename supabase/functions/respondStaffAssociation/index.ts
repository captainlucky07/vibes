// Phase 1 Step 9 — a venue's business owner (or an admin) approves / rejects a
// staff member's request to be associated with that venue.
//
// `public.staff_profiles` UPDATE is `user_id = auth.uid() OR is_admin()` (RLS
// 0017), and `guard_staff_assoc` (0015) blocks a non-privileged writer from
// setting `association_status` to `approved` or touching `approved_by` /
// `approved_at`. So the venue owner cannot approve directly — this function
// does it, as the service role, after verifying the caller.
//
// Mirrors `functions/respondStaffAssociation.js` (Base44): same input
// (`{ staff_profile_id, action: 'approve' | 'reject' }`), same authorization
// intent (admin OR the venue's owner), same approval fields.
//
// AUTHORIZATION — the Base44 function checks `venue.owner_id === caller`. The
// Supabase business model replaced a single `owner_id` with `business_members`,
// so the equivalent is: the caller is a `business_owner` member of the business
// that owns `staff_profiles.venue_id` (the same translation Step 7 made for
// `createVenue`). Any member role below `business_owner` is NOT sufficient.
//
// PRODUCT/SECURITY DECISION (Step 9 audit) — approval also sets
// `verification_status = 'verified'`. This preserves the existing Base44
// behavior. Decoupling "venue confirmed this person works here" from
// "identity/profile verified" was considered and deferred: the admin
// verification screen (`AdminVerifications.jsx`) has NO separate
// staff-identity-verification action — its staff branch always calls THIS
// function — so decoupling would strand a staff member whose
// `verification_status` is `pending` with no way to resolve it. Decoupling
// cleanly needs a small UI change (a distinct "verify identity" action for
// staff) and no schema change; it is recommended as a follow-up, not done here.
// See the Step 9 report and docs/ARCHITECTURE.md.
//
// Deno runtime. The service-role key never leaves this process.

import { json, preflight } from '../_shared/http.ts';
import { envReady, resolveCaller, serviceClient } from '../_shared/auth.ts';

const ACTIONS = new Set(['approve', 'reject']);

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!envReady()) return json({ error: 'Server misconfigured' }, 500);

  try {
    // ---- 1. authenticate the caller (verified token only) ----------------
    const caller = await resolveCaller(req);
    if (!caller) return json({ error: 'Unauthorized' }, 401);

    // ---- 2. parse + validate -----------------------------------------
    const body = await req.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid payload' }, 400);
    }
    const b = body as Record<string, unknown>;
    const staffProfileId = typeof b.staff_profile_id === 'string' ? b.staff_profile_id : '';
    const action = typeof b.action === 'string' ? b.action : '';
    if (!staffProfileId || !ACTIONS.has(action)) return json({ error: 'Invalid request' }, 400);

    const admin = serviceClient();

    // ---- 3. load the staff profile ---------------------------------
    const { data: staff, error: sErr } = await admin
      .from('staff_profiles')
      .select('id, venue_id')
      .eq('id', staffProfileId)
      .maybeSingle();
    if (sErr) {
      console.error('respondStaffAssociation: staff lookup failed', sErr.message);
      return json({ error: 'Could not respond to this request' }, 500);
    }
    if (!staff) return json({ error: 'Staff profile not found' }, 404);

    // ---- 4. authorize: admin, or a business_owner of the venue's business
    let authorized = false;
    const { data: adminRole } = await admin
      .from('user_roles').select('user_id')
      .eq('user_id', caller.id).eq('role', 'admin').maybeSingle();
    if (adminRole) authorized = true;

    if (!authorized && staff.venue_id) {
      const { data: venue } = await admin
        .from('venues').select('business_id').eq('id', staff.venue_id).maybeSingle();
      if (venue) {
        const { data: membership } = await admin
          .from('business_members').select('role')
          .eq('business_id', venue.business_id)
          .eq('user_id', caller.id)
          .eq('role', 'business_owner')
          .maybeSingle();
        authorized = Boolean(membership);
      }
    }
    if (!authorized) return json({ error: 'Not authorized for this venue' }, 403);

    // ---- 5. update as the service role -----------------------------
    const now = new Date().toISOString();
    const patch = action === 'approve'
      ? {
        association_status: 'approved',
        approved_by: caller.id,
        approved_at: now,
        verification_status: 'verified',
      }
      : { association_status: 'rejected' };

    const { data: updated, error: uErr } = await admin
      .from('staff_profiles')
      .update(patch)
      .eq('id', staffProfileId)
      .select('*, venues(name)')
      .single();
    if (uErr || !updated) {
      console.error('respondStaffAssociation: update failed', uErr?.message);
      return json({ error: 'Could not respond to this request' }, 500);
    }

    return json({ staff: updated });
  } catch (e) {
    console.error('respondStaffAssociation: unhandled', e instanceof Error ? e.message : e);
    return json({ error: 'Internal error' }, 500);
  }
});
