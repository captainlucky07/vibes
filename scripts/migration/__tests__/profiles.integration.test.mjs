import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers } from '../lib/supabase-admin.mjs';
import { migrateOne, OPENING_BALANCE_REF_TYPE } from '../lib/migrate.mjs';
import { buildProfilePlan, migrateProfileOne } from '../lib/profiles.mjs';
import { reconcileProfiles } from '../lib/reconcile-profiles.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;

const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
const canRun = stackUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 9);

/** Step 5: create the auth.users row (+ trigger profile) the way production would. */
async function seedAuthUser(admin, src) {
  const { plan } = mapUser(src);
  await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
  return plan;
}

describe.skipIf(!canRun)('Phase 1 Step 6 — profiles migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  it('lands the profile columns onto the Step-5 auth user, without creating anything', async () => {
    const src = {
      id: crypto.randomUUID(), email: `p_${rid()}@vibes.test`, display_name: 'Prof One',
      username: `pu_${rid()}`, city: 'Cape Town', bio: 'nightowl', avatar_url: 'https://cdn/p.png',
      music_tastes: ['Deep House', 'Gqom'], nightlife_interests: ['Live'], budget_preference: 'high',
      lat: -33.92, lng: 18.42, primary_role: 'promoter', is_verified: true, verification_type: 'id',
      coin_balance: 45,
    };
    await seedAuthUser(admin, src);
    const authByEmail = await listAllAuthUsers(admin);
    const plan = buildProfilePlan(src);

    const r = await migrateProfileOne(admin, plan, { apply: true, confirmAdmins: false, authByEmail });
    expect(r.action).toBe('unchanged'); // Step 5 already wrote the same values
    expect(r.authId).toBe(src.id.toLowerCase());

    const { data: profs } = await admin.from('profiles').select('*').eq('id', r.authId);
    expect(profs).toHaveLength(1);
    expect(profs[0].display_name).toBe('Prof One');
    expect(profs[0].city).toBe('Cape Town');
    expect(profs[0].avatar_path).toBe('https://cdn/p.png');
    expect(profs[0].music_tastes).toEqual(['Deep House', 'Gqom']);
    expect(profs[0].primary_role).toBe('promoter');
    expect(profs[0].is_verified).toBe(true);
  });

  it('detects and writes a real drift, then is idempotent on re-run', async () => {
    const src = { id: crypto.randomUUID(), email: `d_${rid()}@vibes.test`, display_name: 'Drifter', city: 'Durban' };
    await seedAuthUser(admin, src);

    // simulate drift: something changed the row after Step 5
    await admin.from('profiles').update({ city: 'STALE', bio: 'old' }).eq('id', src.id.toLowerCase());

    const authByEmail = await listAllAuthUsers(admin);
    const plan = buildProfilePlan(src);

    const dry = await migrateProfileOne(admin, plan, { apply: false, confirmAdmins: false, authByEmail });
    expect(dry.action).toBe('would-update');
    expect(dry.changed).toEqual(expect.arrayContaining(['city']));

    const r1 = await migrateProfileOne(admin, plan, { apply: true, confirmAdmins: false, authByEmail });
    expect(r1.action).toBe('updated');
    expect(r1.changed).toContain('city');

    const { data: after1 } = await admin.from('profiles').select('city').eq('id', src.id.toLowerCase()).single();
    expect(after1.city).toBe('Durban');

    const r2 = await migrateProfileOne(admin, plan, { apply: true, confirmAdmins: false, authByEmail });
    expect(r2.action).toBe('unchanged');
    expect(r2.changed).toEqual([]);
  });

  it('never touches coin_balance (Step 5 / rewards owns it)', async () => {
    const src = { id: crypto.randomUUID(), email: `c_${rid()}@vibes.test`, display_name: 'Coins', coin_balance: 77 };
    await seedAuthUser(admin, src);
    await admin.from('profiles').update({ display_name: 'STALE' }).eq('id', src.id.toLowerCase());

    const plan = buildProfilePlan(src);
    await migrateProfileOne(admin, plan, { apply: true, confirmAdmins: false, authByEmail: await listAllAuthUsers(admin) });

    const { data: p } = await admin.from('profiles').select('coin_balance, display_name').eq('id', src.id.toLowerCase()).single();
    expect(Number(p.coin_balance)).toBe(77);         // untouched
    expect(p.display_name).toBe('Coins');            // profile field corrected
    const { data: led } = await admin.from('reward_ledger').select('id')
      .eq('user_id', src.id.toLowerCase()).eq('ref_type', OPENING_BALANCE_REF_TYPE);
    expect(led).toHaveLength(1);                     // still exactly one, not re-added
  });

  it('skips (reports) a user Step 5 has not migrated — never creates an auth user', async () => {
    const email = `orphan_${rid()}@vibes.test`;
    const before = await listAllAuthUsers(admin);
    const plan = buildProfilePlan({ id: crypto.randomUUID(), email, display_name: 'Orphan' });

    const r = await migrateProfileOne(admin, plan, { apply: true, confirmAdmins: false, authByEmail: before });
    expect(r.action).toBe('skipped(no-auth-user)');
    expect(r.notes.join(' ')).toMatch(/migrate-users/);

    const after = await listAllAuthUsers(admin);
    expect(after.has(email)).toBe(false); // nothing created
  });

  it('platform-admin grant is opt-in: no user_roles row without --confirm-admins', async () => {
    const src = { id: crypto.randomUUID(), email: `padm_${rid()}@vibes.test`, role: 'admin', display_name: 'PAdm' };
    await seedAuthUser(admin, src);
    const plan = buildProfilePlan(src);

    const r1 = await migrateProfileOne(admin, plan, { apply: true, confirmAdmins: false, authByEmail: await listAllAuthUsers(admin) });
    expect(r1.adminGranted).toBe(false);
    expect(r1.notes.join(' ')).toMatch(/NOT granting/);
    const { data: roles0 } = await admin.from('user_roles').select('role').eq('user_id', r1.authId);
    expect(roles0 ?? []).toHaveLength(0);

    const r2 = await migrateProfileOne(admin, plan, { apply: true, confirmAdmins: true, authByEmail: await listAllAuthUsers(admin) });
    expect(r2.adminGranted).toBe(true);
    const { data: roles1 } = await admin.from('user_roles').select('role').eq('user_id', r2.authId);
    expect(roles1.map((x) => x.role)).toContain('admin');
  });

  it('reconcileProfiles: clean batch passes; injected drift is reported, not fixed', async () => {
    const batch = [
      { id: crypto.randomUUID(), email: `r1_${rid()}@vibes.test`, display_name: 'R1', city: 'Jozi', is_verified: true },
      { id: crypto.randomUUID(), email: `r2_${rid()}@vibes.test`, display_name: 'R2', status: 'deactivated', deactivation_reason: 'left' },
    ];
    for (const u of batch) await seedAuthUser(admin, u);
    for (const u of batch) {
      await migrateProfileOne(admin, buildProfilePlan(u), { apply: true, confirmAdmins: false, authByEmail: await listAllAuthUsers(admin) });
    }

    const clean = await reconcileProfiles(admin, batch);
    expect(clean.pass).toBe(true);
    expect(clean.discrepancies.mismatchedDisplayNames).toHaveLength(0);
    expect(clean.discrepancies.missingProfileIds).toHaveLength(0);
    expect(clean.discrepancies.duplicateProfiles).toBe(0);

    // inject drift directly in the DB — reconcile must SEE it and NOT correct it
    await admin.from('profiles').update({ display_name: 'TAMPERED' }).eq('id', batch[0].id.toLowerCase());
    const drifted = await reconcileProfiles(admin, batch);
    expect(drifted.pass).toBe(false);
    expect(drifted.discrepancies.mismatchedDisplayNames[0]).toMatchObject({
      email: batch[0].email, base44: 'R1', supabase: 'TAMPERED',
    });
    const { data: stillTampered } = await admin.from('profiles').select('display_name').eq('id', batch[0].id.toLowerCase()).single();
    expect(stillTampered.display_name).toBe('TAMPERED'); // read-only: not silently fixed
  });
});
