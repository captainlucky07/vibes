import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await req.json().catch(() => ({}));
    const { staff_profile_id, action } = body;
    if (!staff_profile_id || !['approve', 'reject'].includes(action)) {
      return Response.json({ error: 'Invalid request' }, { status: 400 });
    }
    const staff = await base44.asServiceRole.entities.StaffProfile.get(staff_profile_id);
    if (!staff) return Response.json({ error: 'Staff profile not found' }, { status: 404 });

    let authorized = user.role === 'admin';
    if (!authorized && staff.venue_id) {
      const venue = await base44.asServiceRole.entities.Venue.get(staff.venue_id).catch(() => null);
      if (venue && venue.owner_id === user.id) authorized = true;
    }
    if (!authorized) return Response.json({ error: 'Not authorized for this venue' }, { status: 403 });

    const now = new Date().toISOString();
    const update = action === 'approve'
      ? { association_status: 'approved', approved_by: user.id, approved_at: now, verification_status: 'verified', verified: true }
      : { association_status: 'rejected' };
    const updated = await base44.asServiceRole.entities.StaffProfile.update(staff_profile_id, update);
    return Response.json({ staff: updated });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
