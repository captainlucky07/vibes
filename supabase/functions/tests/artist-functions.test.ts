/**
 * Phase 1 Step 9 — the `respondEventArtist` and `respondStaffAssociation` Edge
 * Functions, against the real local edge runtime + Postgres. Auto-skips unless
 * `npx supabase start` is up.
 *
 * A service-role key (`SUPABASE_SERVICE_ROLE_KEY` in the shell) is used ONLY by
 * the test to seed / assert DB state — it never reaches a function. Callers
 * authenticate with a real user access token; the function derives identity
 * from that token alone.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const ANON = process.env.SUPABASE_ANON_KEY as string;
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;

const eaUp = await fetch(`${URL}/functions/v1/respondEventArtist`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const saUp = await fetch(`${URL}/functions/v1/respondStaffAssociation`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  signal: AbortSignal.timeout(2500),
}).then((r) => r.status === 401).catch(() => false);
const canRun = eaUp && saUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 9);

async function call(fn: string, body: unknown, token?: string | null) {
  const res = await fetch(`${URL}/functions/v1/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) as Record<string, unknown> | null };
}

describe.skipIf(!canRun)('artist Edge Functions (local stack)', () => {
  let anon: SupabaseClient;
  let svc: SupabaseClient;

  async function newUser(prefix = 'af') {
    const email = `${prefix}_${rid()}@vibes.test`;
    await anon.auth.signUp({ email, password: 'password123' });
    const { data } = await anon.auth.signInWithPassword({ email, password: 'password123' });
    return { email, token: data.session!.access_token, id: data.user!.id };
  }
  async function makeArtist(userId: string) {
    const { data, error } = await svc.from('artists')
      .insert({ user_id: userId, stage_name: `DJ ${rid()}` }).select('id').single();
    if (error) throw error;
    return data.id as string;
  }
  /** owner user + business + venue (mirrors what createVenue builds). */
  async function makeVenue(ownerId: string) {
    const { data: biz } = await svc.from('businesses')
      .insert({ legal_name: `Biz ${rid()}`, business_type: 'club' }).select('id').single();
    await svc.from('business_members').insert({ business_id: biz!.id, user_id: ownerId, role: 'business_owner' });
    const { data: v } = await svc.from('venues')
      .insert({ business_id: biz!.id, name: `V ${rid()}`, type: 'club', city: 'JHB' }).select('id').single();
    return { businessId: biz!.id as string, venueId: v!.id as string };
  }
  async function makeEvent(venueId: string) {
    const { data } = await svc.from('events').insert({
      kind: 'venue', venue_id: venueId, title: `E ${rid()}`,
      start_at: new Date(Date.now() + 864e5).toISOString(),
    }).select('id').single();
    return data!.id as string;
  }
  async function grantAdmin(userId: string) {
    await svc.from('user_roles').insert({ user_id: userId, role: 'admin' });
  }

  beforeAll(() => {
    anon = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    svc = createClient(URL, SVC as string, { auth: { persistSession: false, autoRefreshToken: false } });
  });

  /* ----------------------------- respondEventArtist ------------------------ */

  describe('respondEventArtist', () => {
    it('unauthenticated → 401; anon-only token → 401', async () => {
      expect((await call('respondEventArtist', { event_artist_id: 'x', action: 'confirm' }, null)).status).toBe(401);
      expect((await call('respondEventArtist', { event_artist_id: 'x', action: 'confirm' }, ANON)).status).toBe(401);
    });

    it('bad action / missing id → 400', async () => {
      const u = await newUser();
      expect((await call('respondEventArtist', { event_artist_id: 'x', action: 'maybe' }, u.token)).status).toBe(400);
      expect((await call('respondEventArtist', { action: 'confirm' }, u.token)).status).toBe(400);
    });

    it('unknown booking → 404', async () => {
      const u = await newUser();
      const r = await call('respondEventArtist',
        { event_artist_id: '00000000-0000-0000-0000-000000000000', action: 'confirm' }, u.token);
      expect(r.status).toBe(404);
    });

    it('the artist who owns the profile CAN confirm; a stranger gets 403', async () => {
      const owner = await newUser('owner');
      const artistUser = await newUser('artist');
      const stranger = await newUser('str');
      const { venueId } = await makeVenue(owner.id);
      const eventId = await makeEvent(venueId);
      const artistId = await makeArtist(artistUser.id);
      const { data: link } = await svc.from('event_artists')
        .insert({ event_id: eventId, artist_id: artistId, requested_by: owner.id }).select('id').single();

      // a stranger cannot respond
      const bad = await call('respondEventArtist', { event_artist_id: link!.id, action: 'confirm' }, stranger.token);
      expect(bad.status).toBe(403);

      // the artist can
      const ok = await call('respondEventArtist', { event_artist_id: link!.id, action: 'confirm' }, artistUser.token);
      expect(ok.status).toBe(200);
      const ea = ok.body!.event_artist as Record<string, unknown>;
      expect(ea.status).toBe('confirmed');
      expect(ea.responded_at).toBeTruthy();

      const dec = await call('respondEventArtist', { event_artist_id: link!.id, action: 'decline' }, artistUser.token);
      expect((dec.body!.event_artist as Record<string, unknown>).status).toBe('declined');
    });

    it('an admin CAN respond to any booking; a client-supplied user_id is ignored', async () => {
      const owner = await newUser('owner');
      const artistUser = await newUser('artist');
      const adminUser = await newUser('adm');
      await grantAdmin(adminUser.id);
      const { venueId } = await makeVenue(owner.id);
      const eventId = await makeEvent(venueId);
      const artistId = await makeArtist(artistUser.id);
      const { data: link } = await svc.from('event_artists')
        .insert({ event_id: eventId, artist_id: artistId, requested_by: owner.id }).select('id').single();

      const r = await call('respondEventArtist',
        { event_artist_id: link!.id, action: 'confirm', user_id: artistUser.id }, adminUser.token);
      expect(r.status).toBe(200);
    });
  });

  /* -------------------------- respondStaffAssociation --------------------- */

  describe('respondStaffAssociation', () => {
    async function pendingStaff(venueId: string) {
      const staffUser = await newUser('staff');
      const { data } = await svc.from('staff_profiles')
        .insert({ user_id: staffUser.id, full_name: `S ${rid()}`, venue_id: venueId, association_status: 'pending' })
        .select('id').single();
      return { staffUser, staffId: data!.id as string };
    }

    it('unauthenticated → 401; bad action → 400; unknown profile → 404', async () => {
      expect((await call('respondStaffAssociation', { staff_profile_id: 'x', action: 'approve' }, null)).status).toBe(401);
      const u = await newUser();
      expect((await call('respondStaffAssociation', { staff_profile_id: 'x', action: 'nope' }, u.token)).status).toBe(400);
      expect((await call('respondStaffAssociation',
        { staff_profile_id: '00000000-0000-0000-0000-000000000000', action: 'approve' }, u.token)).status).toBe(404);
    });

    it('the venue business owner CAN approve; approval sets the fields (+ the documented verification coupling)', async () => {
      const owner = await newUser('owner');
      const { venueId } = await makeVenue(owner.id);
      const { staffId } = await pendingStaff(venueId);

      const r = await call('respondStaffAssociation', { staff_profile_id: staffId, action: 'approve' }, owner.token);
      expect(r.status).toBe(200);
      const s = r.body!.staff as Record<string, unknown>;
      expect(s.association_status).toBe('approved');
      expect(s.approved_by).toBe(owner.id);
      expect(s.approved_at).toBeTruthy();
      expect(s.verification_status).toBe('verified'); // Step 9 decision: preserved coupling
    });

    it('a non-owner (incl. a business_staff member) is refused with 403', async () => {
      const owner = await newUser('owner');
      const staffMember = await newUser('bs');
      const stranger = await newUser('str');
      const { businessId, venueId } = await makeVenue(owner.id);
      await svc.from('business_members').insert({ business_id: businessId, user_id: staffMember.id, role: 'business_staff' });
      const { staffId } = await pendingStaff(venueId);

      expect((await call('respondStaffAssociation', { staff_profile_id: staffId, action: 'approve' }, stranger.token)).status).toBe(403);
      // a mere business_staff member is NOT a business_owner → 403
      expect((await call('respondStaffAssociation', { staff_profile_id: staffId, action: 'approve' }, staffMember.token)).status).toBe(403);
    });

    it('reject sets association_status=rejected only (no verification side effect)', async () => {
      const owner = await newUser('owner');
      const { venueId } = await makeVenue(owner.id);
      const { staffId } = await pendingStaff(venueId);
      const r = await call('respondStaffAssociation', { staff_profile_id: staffId, action: 'reject' }, owner.token);
      expect(r.status).toBe(200);
      const s = r.body!.staff as Record<string, unknown>;
      expect(s.association_status).toBe('rejected');
      expect(s.verification_status).toBe('none');
    });

    it('an admin CAN approve regardless of venue ownership', async () => {
      const owner = await newUser('owner');
      const adminUser = await newUser('adm');
      await grantAdmin(adminUser.id);
      const { venueId } = await makeVenue(owner.id);
      const { staffId } = await pendingStaff(venueId);
      const r = await call('respondStaffAssociation', { staff_profile_id: staffId, action: 'approve' }, adminUser.token);
      expect(r.status).toBe(200);
    });

    it('RLS is intact: the venue owner still cannot approve with a direct client write', async () => {
      const owner = await newUser('owner');
      const { venueId } = await makeVenue(owner.id);
      const { staffId } = await pendingStaff(venueId);
      const ownerClient = createClient(URL, ANON, { auth: { persistSession: false } });
      await ownerClient.auth.signInWithPassword({ email: owner.email, password: 'password123' });
      const { data, error } = await ownerClient.from('staff_profiles')
        .update({ association_status: 'approved' }).eq('id', staffId).select();
      // RLS hides the row from the owner → 0 rows, no error
      expect(error).toBeNull();
      expect(data ?? []).toHaveLength(0);
    });
  });
});
