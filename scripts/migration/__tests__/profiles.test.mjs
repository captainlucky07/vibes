import { describe, it, expect } from 'vitest';
import {
  buildProfilePlan, analyzeProfiles, sameValue,
  PROFILE_COLUMNS, PROFILE_MIGRATION_VERSION,
} from '../lib/profiles.mjs';

const UUID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

describe('sameValue', () => {
  it('treats null / undefined / empty string as equal', () => {
    expect(sameValue(null, undefined)).toBe(true);
    expect(sameValue('', null)).toBe(true);
    expect(sameValue(null, '')).toBe(true);
  });
  it('compares string arrays element-wise', () => {
    expect(sameValue(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameValue(['a'], ['a', 'b'])).toBe(false);
    expect(sameValue([], null)).toBe(true);
  });
  it('compares numbers loosely (bigint columns come back as strings)', () => {
    expect(sameValue(30, '30')).toBe(true);
    expect(sameValue(-25.75, -25.75)).toBe(true);
  });
  it('distinguishes real differences', () => {
    expect(sameValue('Alice', 'Bob')).toBe(false);
    expect(sameValue(true, false)).toBe(false);
  });
});

describe('buildProfilePlan', () => {
  const src = {
    id: UUID, email: 'Jane@VIBES.test', display_name: 'Jane', username: 'janed',
    city: 'Pretoria', phone: '0721234567', bio: 'hi', avatar_url: 'https://cdn/x.jpg',
    music_tastes: ['Amapiano'], nightlife_interests: ['Rooftop'], budget_preference: 'mid',
    lat: -25.75, lng: 28.19, primary_role: 'dj', role: 'user',
    coin_balance: 30, is_verified: true, verification_type: 'official', status: 'active',
  };
  const p = buildProfilePlan(src);

  it('is mappable and resolves identity via the Step 5 rules', () => {
    expect(p.ok).toBe(true);
    expect(p.email).toBe('jane@vibes.test');
    expect(p.authId).toBe(UUID.toLowerCase());
    expect(p.legacyId).toBe(UUID);
  });

  it('carries only the profile-owned columns, no coin_balance / id / timestamps', () => {
    expect(Object.keys(p.profile).sort()).toEqual([...PROFILE_COLUMNS].sort());
    expect(p.profile).not.toHaveProperty('coin_balance');
    expect(p.profile).not.toHaveProperty('id');
    expect(p.profile).not.toHaveProperty('created_at');
  });

  it('maps avatar_url → avatar_path and keeps arrays / numbers', () => {
    expect(p.profile.avatar_path).toBe('https://cdn/x.jpg');
    expect(p.profile.music_tastes).toEqual(['Amapiano']);
    expect(p.profile.lat).toBe(-25.75);
    expect(p.profile.primary_role).toBe('dj');
    expect(p.profile.is_verified).toBe(true);
  });

  it('never emits primary_role "admin" (CHECK constraint)', () => {
    const a = buildProfilePlan({ id: UUID, email: 'a@b.io', primary_role: 'admin', role: 'admin' });
    expect(a.profile.primary_role).toBe('user');
    expect(a.isAdmin).toBe(true); // admin-ness surfaces via user_roles, gated by --confirm-admins
  });

  it('clamps an unknown status to active and preserves valid ones', () => {
    expect(buildProfilePlan({ id: UUID, email: 'a@b.io', status: 'weird' }).profile.status).toBe('active');
    expect(buildProfilePlan({ id: UUID, email: 'a@b.io', status: 'deactivated', deactivation_reason: 'left' }).profile.status).toBe('deactivated');
  });

  it('rejects an unusable email', () => {
    expect(buildProfilePlan({ id: UUID, email: 'nope' }).ok).toBe(false);
    expect(buildProfilePlan({ id: UUID }).reason).toBe('missing-or-invalid-email');
  });
});

describe('analyzeProfiles', () => {
  const users = [
    { id: UUID, email: 'a@vibes.test', display_name: 'A' },
    { id: 'a1b2c3d4-e5f6-4a7b-8c9d-000000000002', email: 'b@vibes.test', role: 'admin' },
    { id: 'a1b2c3d4-e5f6-4a7b-8c9d-000000000003', email: 'BROKEN' },
    { id: 'a1b2c3d4-e5f6-4a7b-8c9d-000000000004', email: 'a@vibes.test' }, // dup
  ];
  const a = analyzeProfiles(users);

  it('reports the counts a runbook needs', () => {
    expect(a.base44UserCount).toBe(4);
    expect(a.mappableProfileCount).toBe(3);
    expect(a.unmappable).toHaveLength(1);
    expect(a.duplicateEmails).toEqual([{ email: 'a@vibes.test', count: 2 }]);
    expect(a.adminUsers.map((x) => x.email)).toEqual(['b@vibes.test']);
    expect(a.version).toBe(PROFILE_MIGRATION_VERSION);
  });
});
