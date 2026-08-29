import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';

// Self-service account deactivation. `User.update` RLS is admin-only, so status
// changes must go through a function. This is a soft deactivation (hide + block);
// full account deletion (data handling, ticket/booking handling, session
// invalidation) is a later phase and legally scoped work.

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const reason = typeof body.reason === 'string' ? body.reason.slice(0, 500) : '';

    const updated = await base44.asServiceRole.entities.User.update(user.id, {
      status: 'deactivated',
      deactivation_reason: reason,
    });
    return Response.json({ user: updated });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
