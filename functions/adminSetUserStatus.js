import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';

// Admin suspends / reactivates a user. `User.update` RLS is admin-only, so this
// works from an admin session; it exists as the explicit, auditable entry point
// (Phase 12 adds the audit-log write here).

const ALLOWED = new Set(['active', 'suspended', 'banned', 'deactivated']);

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (user.role !== 'admin') return Response.json({ error: 'Admin access required' }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    const { user_id, status } = body;
    if (!user_id || !ALLOWED.has(status)) {
      return Response.json({ error: 'Invalid request' }, { status: 400 });
    }
    if (user_id === user.id && status !== 'active') {
      return Response.json({ error: 'Cannot suspend your own account' }, { status: 400 });
    }

    const updated = await base44.asServiceRole.entities.User.update(user_id, { status });
    return Response.json({ user: updated });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
