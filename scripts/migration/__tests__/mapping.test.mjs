import { describe, it, expect } from 'vitest';
import {
  MIGRATION_VERSION, isUuid, normalizeEmail, resolveEmailConfirmed,
  isAdminUser, mapUser, analyzeExport,
} from '../lib/mapping.mjs';

const UUID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

describe('isUuid', () => {
  it('accepts a v4 uuid, rejects junk', () => {
    expect(isUuid(UUID)).toBe(true);
    expect(isUuid('not-a-uuid')).toBe(false);
    expect(isUuid('123')).toBe(false);
    expect(isUuid(null)).toBe(false);
  });
});

describe('normalizeEmail', () => {
  it('lowercases + trims valid, nulls invalid', () => {
    expect(normalizeEmail('  Foo@Bar.CoM ')).toBe('foo@bar.com');
    expect(normalizeEmail('')).toBe(null);
    expect(normalizeEmail('nope')).toBe(null);
    expect(normalizeEmail('a@b')).toBe(null);
    expect(normalizeEmail(undefined)).toBe(null);
  });
});

describe('resolveEmailConfirmed', () => {
  it('reads an explicit boolean under any known key', () => {
    expect(resolveEmailConfirmed({ email_verified: false })).toEqual({ confirmed: false, source: 'email_verified' });
    expect(resolveEmailConfirmed({ verified: true })).toEqual({ confirmed: true, source: 'verified' });
  });
  it('defaults to confirmed (blueprint §6 — OTP-verified accounts)', () => {
    expect(resolveEmailConfirmed({})).toEqual({ confirmed: true, source: 'default(assumed-confirmed)' });
  });
});

describe('isAdminUser', () => {
  it('true for role admin or roles[] containing admin', () => {
    expect(isAdminUser({ role: 'admin' })).toBe(true);
    expect(isAdminUser({ roles: ['user', 'admin'] })).toBe(true);
    expect(isAdminUser({ role: 'user', roles: ['dj'] })).toBe(false);
  });
});

describe('mapUser — happy path + UUID preservation', () => {
  const src = {
    id: UUID, email: 'Jane@VIBES.test', display_name: 'Jane', username: 'janed',
    city: 'Pretoria', phone: '0721234567', bio: 'hi', avatar_url: 'https://cdn/x.jpg',
    music_tastes: ['Amapiano'], nightlife_interests: ['Rooftop'], budget_preference: 'mid',
    lat: -25.75, lng: 28.19, primary_role: 'dj', role: 'user', roles: ['user'],
    coin_balance: 30, is_verified: true, verification_type: 'official', status: 'active',
    email_verified: true,
  };
  const { ok, plan } = mapUser(src);

  it('is mappable and keeps the Base44 uuid as the auth id', () => {
    expect(ok).toBe(true);
    expect(plan.keepUuid).toBe(true);
    expect(plan.authId).toBe(UUID.toLowerCase());
    expect(plan.legacyId).toBe(UUID);
  });
  it('carries legacy_base44_id + migration_version in app_metadata', () => {
    expect(plan.appMetadata).toEqual({ legacy_base44_id: UUID, migration_version: MIGRATION_VERSION });
  });
  it('normalises the email and profile fields', () => {
    expect(plan.email).toBe('jane@vibes.test');
    expect(plan.profile.display_name).toBe('Jane');
    expect(plan.profile.avatar_path).toBe('https://cdn/x.jpg'); // avatar_url -> avatar_path
    expect(plan.profile.music_tastes).toEqual(['Amapiano']);
    expect(plan.profile.primary_role).toBe('dj');
    expect(plan.profile.is_verified).toBe(true);
  });
  it('computes the opening coin balance as a positive integer', () => {
    expect(plan.openingCoins).toBe(30);
  });
  it('emailConfirm honours the source', () => {
    expect(plan.emailConfirm).toBe(true);
    expect(plan.emailConfirmSource).toBe('email_verified');
  });
});

describe('mapUser — edge cases', () => {
  it('missing / invalid email → not mappable', () => {
    expect(mapUser({ id: UUID }).ok).toBe(false);
    expect(mapUser({ id: UUID, email: 'broken' }).ok).toBe(false);
    expect(mapUser({ id: UUID }).reason).toBe('missing-or-invalid-email');
  });

  it('non-uuid legacy id → authId null (GoTrue assigns), legacy preserved', () => {
    const { plan } = mapUser({ id: 'legacy-42', email: 'x@y.io' });
    expect(plan.keepUuid).toBe(false);
    expect(plan.authId).toBe(null);
    expect(plan.legacyId).toBe('legacy-42');
    expect(plan.appMetadata.legacy_base44_id).toBe('legacy-42');
  });

  it('primary_role "admin" → "user" (CHECK does not allow admin)', () => {
    expect(mapUser({ id: UUID, email: 'a@b.io', primary_role: 'admin' }).plan.profile.primary_role).toBe('user');
  });

  it('unknown primary_role → "user"', () => {
    expect(mapUser({ id: UUID, email: 'a@b.io', primary_role: 'advertiser' }).plan.profile.primary_role).toBe('user');
  });

  it('display_name falls back full_name → email local part', () => {
    expect(mapUser({ id: UUID, email: 'a@b.io', full_name: 'Full N' }).plan.profile.display_name).toBe('Full N');
    expect(mapUser({ id: UUID, email: 'alpha@b.io' }).plan.profile.display_name).toBe('alpha');
  });

  it('zero / negative / non-numeric coin balance → 0 opening coins', () => {
    expect(mapUser({ id: UUID, email: 'a@b.io', coin_balance: 0 }).plan.openingCoins).toBe(0);
    expect(mapUser({ id: UUID, email: 'a@b.io', coin_balance: -5 }).plan.openingCoins).toBe(0);
    expect(mapUser({ id: UUID, email: 'a@b.io', coin_balance: 'x' }).plan.openingCoins).toBe(0);
    expect(mapUser({ id: UUID, email: 'a@b.io', coin_balance: 12.9 }).plan.openingCoins).toBe(12);
  });

  it('invalid status → active', () => {
    expect(mapUser({ id: UUID, email: 'a@b.io', status: 'weird' }).plan.profile.status).toBe('active');
    expect(mapUser({ id: UUID, email: 'a@b.io', status: 'banned' }).plan.profile.status).toBe('banned');
  });
});

describe('analyzeExport — reconciliation pre-flight', () => {
  const users = [
    { id: UUID, email: 'a@vibes.test', coin_balance: 30 },
    { id: 'a1b2c3d4-e5f6-4a7b-8c9d-000000000002', email: 'b@vibes.test', coin_balance: 0, role: 'admin' },
    { id: 'legacy-3', email: 'c@vibes.test', coin_balance: 100 },
    { id: 'a1b2c3d4-e5f6-4a7b-8c9d-000000000004', email: 'BROKEN' },
    { id: 'a1b2c3d4-e5f6-4a7b-8c9d-000000000005', email: 'a@vibes.test' }, // dup email
  ];
  const a = analyzeExport(users);

  it('counts everything the runbook needs', () => {
    expect(a.base44UserCount).toBe(5);
    expect(a.mappableUserCount).toBe(4);            // BROKEN dropped
    expect(a.invalidEmail).toHaveLength(1);
    expect(a.generatedUuid.map((g) => g.legacyId)).toEqual(['legacy-3']);
    expect(a.duplicateEmails).toEqual([{ email: 'a@vibes.test', count: 2 }]);
    expect(a.adminUsers.map((x) => x.email)).toEqual(['b@vibes.test']);
    expect(a.totalOpeningCoins).toBe(130);
  });
});
