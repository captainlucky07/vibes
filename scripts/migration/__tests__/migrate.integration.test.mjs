import { describe, it, expect, beforeAll } from 'vitest';
import { mapUser, analyzeExport, MIGRATION_VERSION } from '../lib/mapping.mjs';
import { adminClient, listAllAuthUsers } from '../lib/supabase-admin.mjs';
import { migrateOne, OPENING_BALANCE_REF_TYPE } from '../lib/migrate.mjs';
import { reconcile } from '../lib/reconcile.mjs';

const URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY;

const stackUp = await fetch(`${URL}/auth/v1/health`, { signal: AbortSignal.timeout(2000) })
  .then((r) => r.ok).catch(() => false);
// need the service role key to exercise the admin path
const canRun = stackUp && Boolean(SVC);

const rid = () => Math.random().toString(36).slice(2, 9);

describe.skipIf(!canRun)('Base44 → Supabase user migration (local stack)', () => {
  let admin;
  beforeAll(() => { admin = adminClient(URL, SVC); });

  it('migrates a user: auth.users + profile + opening ledger + coin_balance', async () => {
    const legacyId = crypto.randomUUID();
    const src = {
      id: legacyId, email: `mig_${rid()}@vibes.test`, display_name: 'Migrated One',
      username: `mu_${rid()}`, city: 'Durban', coin_balance: 45, is_verified: true,
      primary_role: 'promoter', email_verified: true, avatar_url: 'https://cdn/a.png',
    };
    const { plan } = mapUser(src);
    const existing = await listAllAuthUsers(admin);

    const r = await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: existing });
    expect(r.action).toBe('created');
    expect(r.authId).toBe(legacyId.toLowerCase()); // UUID preserved

    // auth.users
    const { data: got } = await admin.auth.admin.getUserById(r.authId);
    expect(got.user?.email).toBe(plan.email);
    expect(got.user?.email_confirmed_at).toBeTruthy();           // confirmed preserved
    expect(got.user?.app_metadata?.legacy_base44_id).toBe(legacyId);
    expect(got.user?.app_metadata?.migration_version).toBe(MIGRATION_VERSION);

    // profile (updated in place; not duplicated)
    const { data: profs } = await admin.from('profiles').select('*').eq('id', r.authId);
    expect(profs).toHaveLength(1);
    expect(profs[0].display_name).toBe('Migrated One');
    expect(profs[0].city).toBe('Durban');
    expect(profs[0].avatar_path).toBe('https://cdn/a.png');
    expect(profs[0].primary_role).toBe('promoter');
    expect(Number(profs[0].coin_balance)).toBe(45);

    // opening ledger row — exactly one, reconciles
    const { data: led } = await admin.from('reward_ledger').select('*')
      .eq('user_id', r.authId).eq('ref_type', OPENING_BALANCE_REF_TYPE);
    expect(led).toHaveLength(1);
    expect(Number(led[0].delta)).toBe(45);
    expect(led[0].reason).toBe('adjustment');
    expect(led[0].ref_id).toBe(legacyId);
  });

  it('is idempotent: a second run creates no duplicates and does not change coins', async () => {
    const src = { id: crypto.randomUUID(), email: `idem_${rid()}@vibes.test`, coin_balance: 20, display_name: 'Idem' };
    const { plan } = mapUser(src);

    await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    const r2 = await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    expect(r2.action).toBe('skipped(already-migrated)');

    const { data: users } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    expect(users.users.filter((u) => u.email === plan.email)).toHaveLength(1);
    const { data: profs } = await admin.from('profiles').select('id').eq('id', r2.authId);
    expect(profs).toHaveLength(1);
    const { data: led } = await admin.from('reward_ledger').select('id')
      .eq('user_id', r2.authId).eq('ref_type', OPENING_BALANCE_REF_TYPE);
    expect(led).toHaveLength(1);
    const { data: p } = await admin.from('profiles').select('coin_balance').eq('id', r2.authId).single();
    expect(Number(p.coin_balance)).toBe(20);
  });

  it('no opening ledger row for a zero-balance user', async () => {
    const src = { id: crypto.randomUUID(), email: `zero_${rid()}@vibes.test`, coin_balance: 0, display_name: 'Zero' };
    const { plan } = mapUser(src);
    const r = await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    const { data: led } = await admin.from('reward_ledger').select('id')
      .eq('user_id', r.authId).eq('ref_type', OPENING_BALANCE_REF_TYPE);
    expect(led ?? []).toHaveLength(0);
    const { data: p } = await admin.from('profiles').select('coin_balance').eq('id', r.authId).single();
    expect(Number(p.coin_balance)).toBe(0);
  });

  it('admin grant is opt-in: no user_roles row without --confirm-admins', async () => {
    const src = { id: crypto.randomUUID(), email: `adm_${rid()}@vibes.test`, role: 'admin', display_name: 'Adm' };
    const { plan } = mapUser(src);

    const r1 = await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    let { data: roles } = await admin.from('user_roles').select('role').eq('user_id', r1.authId);
    expect(roles ?? []).toHaveLength(0);
    expect(r1.notes.join(' ')).toMatch(/NOT granting/);

    // a fresh admin user WITH the flag
    const src2 = { id: crypto.randomUUID(), email: `adm2_${rid()}@vibes.test`, role: 'admin', display_name: 'Adm2' };
    const { plan: plan2 } = mapUser(src2);
    const r2 = await migrateOne(admin, plan2, { apply: true, confirmAdmins: true, existingByEmail: await listAllAuthUsers(admin) });
    ({ data: roles } = await admin.from('user_roles').select('role').eq('user_id', r2.authId));
    expect(roles.map((x) => x.role)).toContain('admin');
  });

  it('dry-run writes nothing', async () => {
    const src = { id: crypto.randomUUID(), email: `dry_${rid()}@vibes.test`, coin_balance: 99, display_name: 'Dry' };
    const { plan } = mapUser(src);
    const r = await migrateOne(admin, plan, { apply: false, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    expect(r.action).toBe('would-create');
    const after = await listAllAuthUsers(admin);
    expect(after.has(plan.email)).toBe(false);
  });

  it('preserves unconfirmed email state', async () => {
    const src = { id: crypto.randomUUID(), email: `unconf_${rid()}@vibes.test`, email_verified: false, display_name: 'U' };
    const { plan } = mapUser(src);
    const r = await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    const { data: got } = await admin.auth.admin.getUserById(r.authId);
    expect(got.user?.email_confirmed_at).toBeFalsy();
  });

  it('a passwordless migrated user can set their first password via the recovery link', async () => {
    // This is the "Set your new password" cutover, exercised at the auth level:
    // migrated user has NO password -> recovery link -> updateUser({ password }) -> can sign in.
    const src = { id: crypto.randomUUID(), email: `pw_${rid()}@vibes.test`, coin_balance: 5, display_name: 'PW' };
    const { plan } = mapUser(src);
    const r = await migrateOne(admin, plan, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });

    // no usable password yet
    const { createClient } = await import('@supabase/supabase-js');
    const anon = createClient(URL, process.env.VITE_SUPABASE_ANON_KEY
      || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
      { auth: { persistSession: false, autoRefreshToken: false } });
    const noPw = await anon.auth.signInWithPassword({ email: plan.email, password: 'anything-12345' });
    expect(noPw.error).toBeTruthy();

    // operator-generated recovery link → verify → recovery session → set password
    const link = await admin.auth.admin.generateLink({ type: 'recovery', email: plan.email });
    expect(link.error).toBeNull();
    const tokenHash = link.data.properties.hashed_token;
    const v = await anon.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
    expect(v.error).toBeNull();
    const upd = await anon.auth.updateUser({ password: 'brand-new-pass-9' });
    expect(upd.error).toBeNull();

    // now sign-in works with the chosen password
    await anon.auth.signOut();
    const ok = await anon.auth.signInWithPassword({ email: plan.email, password: 'brand-new-pass-9' });
    expect(ok.error).toBeNull();
    expect(ok.data.user?.id).toBe(r.authId);
  });

  it('reconcile() passes for a small batch and detects the totals', async () => {
    const batch = [
      { id: crypto.randomUUID(), email: `rec1_${rid()}@vibes.test`, coin_balance: 10, display_name: 'R1' },
      { id: crypto.randomUUID(), email: `rec2_${rid()}@vibes.test`, coin_balance: 0, display_name: 'R2' },
      { id: crypto.randomUUID(), email: `rec3_${rid()}@vibes.test`, coin_balance: 25, display_name: 'R3' },
    ];
    const analysis = analyzeExport(batch);
    const plans = batch.map((u) => mapUser(u).plan);
    for (const p of plans) {
      await migrateOne(admin, p, { apply: true, confirmAdmins: false, existingByEmail: await listAllAuthUsers(admin) });
    }
    const rec = await reconcile(admin, analysis, plans);
    expect(rec.checks.profiles_one_per_user).toBe(true);
    expect(rec.checks.no_duplicate_opening_ledger).toBe(true);
    expect(rec.checks.all_expected_users_present).toBe(true);
    expect(rec.detail.openingCoinsActual).toBeGreaterThanOrEqual(35);
  });
});
