/**
 * Base44 user  →  Supabase (auth.users + profiles + user_roles + opening ledger)
 *
 * PURE functions only — no network, no secrets, no side effects. This is the
 * single source of truth for the field mapping and is unit-tested in full
 * (scripts/migration/__tests__/mapping.test.mjs).
 *
 * Phase 1 Step 5. Base44 stays live; this only prepares Supabase Auth.
 *
 * Field-mapping decisions (see scripts/migration/README.md → "User mapping"):
 *   - Base44 entity ids are v4 UUIDs, so the Base44 id is REUSED as the Supabase
 *     auth.users id (verified: GoTrue admin createUser accepts a custom id).
 *     `legacy_base44_id` is ALWAYS also stored in app_metadata so identity is
 *     never lost even if a non-UUID id is ever encountered.
 *   - avatar_url → profiles.avatar_path (closest column; value stays a URL until
 *     storage migration — services/auth maps it back to `avatar_url`).
 *   - primary_role: 'admin' is not allowed by the profiles CHECK → mapped to
 *     'user'; platform-admin is conveyed via user_roles instead.
 *   - role/roles: only 'admin' is carried, into user_roles, and only when the
 *     operator passes --confirm-admins (blueprint §9: "after manual confirm").
 *   - email confirmation: preserved from the export when a boolean is present,
 *     else defaults to CONFIRMED (blueprint §6 — Base44 accounts are OTP-verified).
 *   - coin_balance: ONE opening-balance ledger row (reason 'adjustment',
 *     ref_type 'migration:opening_balance'); never written straight to profiles
 *     without the matching ledger entry.
 */

/** Idempotency marker written to auth.users.app_metadata.migration_version. */
export const MIGRATION_VERSION = 'phase1-step5-v1';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(v) {
  return typeof v === 'string' && UUID_RE.test(v);
}

const PRIMARY_ROLE_ALLOWED = new Set(['user', 'business', 'dj', 'promoter', 'staff']);

/** Normalise a possibly-messy email. Returns null when unusable. */
export function normalizeEmail(raw) {
  if (typeof raw !== 'string') return null;
  const e = raw.trim().toLowerCase();
  // deliberately permissive — GoTrue does the authoritative check; we only
  // catch blanks and obviously-broken values here.
  if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return null;
  return e;
}

/** Base44 exposes email-confirmed state under a few possible keys, or not at all. */
export function resolveEmailConfirmed(src) {
  for (const k of ['email_confirmed', 'email_verified', 'verified', 'is_email_verified']) {
    if (typeof src?.[k] === 'boolean') return { confirmed: src[k], source: k };
  }
  // Blueprint §6: existing Base44 users are OTP-verified → treat as confirmed.
  return { confirmed: true, source: 'default(assumed-confirmed)' };
}

function firstNonEmpty(...vals) {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (Array.isArray(v) && v.length) return v;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'boolean') return v;
  }
  return undefined;
}

function toArray(v) {
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
}

function toIntCoins(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n); // profiles.coin_balance is bigint; ledger delta is bigint
}

function mapPrimaryRole(raw) {
  if (raw === 'admin') return 'user'; // admin-ness -> user_roles, not the UI hint
  return PRIMARY_ROLE_ALLOWED.has(raw) ? raw : 'user';
}

/** True when this Base44 user should get a platform-admin grant (needs --confirm-admins). */
export function isAdminUser(src) {
  return src?.role === 'admin' || toArray(src?.roles).includes('admin');
}

/**
 * Map one Base44 user record to the full Supabase intent.
 *
 * @param {object} src  a Base44 user object (as exported)
 * @returns {{ ok: boolean, reason?: string, plan?: object }}
 */
export function mapUser(src) {
  const email = normalizeEmail(src?.email);
  if (!email) {
    return { ok: false, reason: 'missing-or-invalid-email' };
  }

  const legacyId = src?.id != null ? String(src.id) : null;
  const keepUuid = isUuid(legacyId);
  const authId = keepUuid ? legacyId.toLowerCase() : null; // null → GoTrue generates one

  const { confirmed: emailConfirm, source: emailConfirmSource } = resolveEmailConfirmed(src);

  const displayName = firstNonEmpty(
    src?.display_name,
    src?.full_name,
    email.split('@')[0],
  );

  const profile = {
    display_name: displayName ?? '',
    username: firstNonEmpty(src?.username) ?? null,
    phone: firstNonEmpty(src?.phone) ?? null,
    date_of_birth: firstNonEmpty(src?.date_of_birth) ?? null,
    city: firstNonEmpty(src?.city) ?? null,
    bio: firstNonEmpty(src?.bio) ?? null,
    avatar_path: firstNonEmpty(src?.avatar_url, src?.avatar_path) ?? null,
    music_tastes: toArray(src?.music_tastes),
    nightlife_interests: toArray(src?.nightlife_interests),
    budget_preference: firstNonEmpty(src?.budget_preference) ?? null,
    lat: Number.isFinite(Number(src?.lat)) ? Number(src.lat) : null,
    lng: Number.isFinite(Number(src?.lng)) ? Number(src.lng) : null,
    primary_role: mapPrimaryRole(src?.primary_role),
    status: ['active', 'suspended', 'banned', 'deactivated'].includes(src?.status)
      ? src.status
      : 'active',
    is_verified: src?.is_verified === true,
    verification_type: firstNonEmpty(src?.verification_type) ?? null,
    deactivation_reason: firstNonEmpty(src?.deactivation_reason) ?? null,
  };

  const openingCoins = toIntCoins(src?.coin_balance);

  return {
    ok: true,
    plan: {
      legacyId,
      keepUuid,
      authId,                 // null → GoTrue assigns; caller records the mapping
      email,
      emailConfirm,
      emailConfirmSource,
      appMetadata: {
        legacy_base44_id: legacyId,
        migration_version: MIGRATION_VERSION,
      },
      userMetadata: { display_name: profile.display_name },
      profile,
      openingCoins,
      isAdmin: isAdminUser(src),
    },
  };
}

/**
 * Reconciliation pre-flight over a whole export. No side effects.
 * @param {object[]} users
 */
export function analyzeExport(users) {
  const list = Array.isArray(users) ? users : [];
  const byEmail = new Map();
  const invalidEmail = [];
  const generatedUuid = [];
  const admins = [];
  let totalCoins = 0;
  let mappable = 0;

  for (const u of list) {
    const m = mapUser(u);
    if (!m.ok) {
      invalidEmail.push({ id: u?.id ?? null, email: u?.email ?? null, reason: m.reason });
      continue;
    }
    mappable += 1;
    const p = m.plan;
    totalCoins += p.openingCoins;
    if (!p.keepUuid) generatedUuid.push({ legacyId: p.legacyId, email: p.email });
    if (p.isAdmin) admins.push({ legacyId: p.legacyId, email: p.email });
    byEmail.set(p.email, (byEmail.get(p.email) ?? 0) + 1);
  }

  const duplicateEmails = [...byEmail.entries()]
    .filter(([, n]) => n > 1)
    .map(([email, count]) => ({ email, count }));

  return {
    base44UserCount: list.length,
    mappableUserCount: mappable,
    expectedSupabaseUserCount: mappable - duplicateEmails.reduce((s, d) => s + (d.count - 1), 0),
    invalidEmail,
    generatedUuid,
    duplicateEmails,
    adminUsers: admins,
    totalOpeningCoins: totalCoins,
  };
}
