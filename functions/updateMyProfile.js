import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';

// Sanctioned path for a user to edit their own profile.
//
// Phase 0.5 scope: role-escalation protection. `User.update` RLS is admin-only,
// so the client cannot self-write `role`, `roles`, `status`, `coin_balance`,
// `is_verified`, `verification_type`. This function writes only the whitelisted
// fields below via the service role.
//
// `primary_role` is a UI hint for which dashboard to open; it is accepted but
// does NOT grant capability — RoleRoute + useActivatedRoles derive real
// capability from owned records (Venue / Artist / PromoterProfile / StaffProfile)
// and the platform-assigned `role` field, neither of which this function touches.

const ALLOWED_FIELDS = new Set([
  'display_name',
  'username',
  'phone',
  'date_of_birth',
  'city',
  'bio',
  'avatar_url',
  'music_tastes',
  'nightlife_interests',
  'budget_preference',
  'lat',
  'lng',
  'primary_role',
]);

const ALLOWED_PRIMARY_ROLE = new Set(['user', 'business', 'dj', 'promoter', 'staff']);

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const patch = {};
    for (const [k, v] of Object.entries(body)) {
      if (!ALLOWED_FIELDS.has(k)) continue;
      if (k === 'primary_role' && !ALLOWED_PRIMARY_ROLE.has(v)) continue;
      patch[k] = v;
    }

    if (Object.keys(patch).length === 0) {
      return Response.json({ error: 'No permitted fields to update' }, { status: 400 });
    }

    const updated = await base44.asServiceRole.entities.User.update(user.id, patch);
    return Response.json({ user: updated });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
