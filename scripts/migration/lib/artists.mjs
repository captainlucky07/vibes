/**
 * Phase 1 Step 9 — ARTISTS-domain migration: Artist, PromoterProfile,
 * StaffProfile and the EventArtist lineup link.
 *
 * Prereqs: Step 5 (auth.users + profiles), Step 7 (venues), Step 8 (events).
 *
 * It:
 *   - resolves each profile's Base44 `user_id` to the EXISTING Step-5 auth id
 *     (by id or `app_metadata.legacy_base44_id`). An unresolved user →
 *     `skipped(user-unresolved)` and reported — NEVER a fabricated profile.
 *   - resolves `staff_profiles.venue_id` to a migrated Supabase venue (Step 7).
 *     An unresolved venue → the staff row still migrates but with `venue_id`
 *     null and any `pending`/`approved` association downgraded to `none`
 *     (loudly noted) — NEVER a fabricated venue.
 *   - resolves `event_artists.event_id` / `artist_id` / `requested_by` to
 *     already-migrated ids. An unresolved event or artist →
 *     `skipped(event-unresolved)` / `skipped(artist-unresolved)`, reported.
 *   - enforces the `unique(user_id)` (profiles) and `unique(event_id, artist_id)`
 *     (lineup) constraints: rows are processed newest-first by `created_date`,
 *     the first per key is migrated, the rest are `skipped(duplicate-*)` and
 *     reported (never silently dropped).
 *   - preserves the Base44 UUID as the primary key when it is a v4 UUID;
 *     otherwise generates one and reports the remap.
 *   - preserves the original `created_date` as `created_at` on INSERT, and
 *     `staff_profiles.approved_at` when present. Drift on an existing row is
 *     reported, never overwritten.
 *   - is value-idempotent.
 *
 * SCHEMA-GAP handling (Step 9 audit — no schema change):
 *   - `Artist.verification_type`     — no column; dropped + noted when present.
 *   - `Artist.account_status`        — 'suspended' folds into verification_status.
 *   - `Artist.verified` (bool)       — Supabase keeps only verification_status.
 *   - `PromoterProfile.photo_url`    — no column; dropped + noted when present.
 *   - `EventArtist.role`             — no column; `billing` takes its default
 *                                      unless the value is a real ea_billing word.
 *
 * PURE mapping below; the engines take an admin client. Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const ARTIST_MIGRATION_VERSION = 'phase1-step9-artists-v1';

// public.verification_status — Base44's set is a subset.
const VERIF_STATUS = new Set([
  'none', 'pending', 'under_review', 'more_info', 'verified', 'rejected', 'suspended',
]);
// public.staff_assoc_status
const ASSOC_STATUS = new Set(['none', 'pending', 'approved', 'rejected']);
// public.ea_billing / public.ea_status
const EA_BILLING = new Set(['headliner', 'co_headliner', 'support', 'guest']);
const EA_STATUS = new Set(['pending', 'confirmed', 'declined', 'withdrawn']);

export const ARTIST_COLUMNS = [
  'stage_name', 'real_name', 'bio', 'city', 'genres', 'photo_path', 'cover_path',
  'social_links', 'sample_links', 'verification_status', 'admin_feedback', 'follower_count',
];
export const PROMOTER_COLUMNS = [
  'organization_name', 'bio', 'city', 'contact_email', 'contact_phone', 'website',
  'social_links', 'verification_status', 'admin_feedback',
];
export const STAFF_COLUMNS = [
  'full_name', 'bio', 'experience_years', 'specialties', 'city', 'photo_path',
  'association_status', 'verification_status', 'admin_feedback',
];
export const EVENT_ARTIST_COLUMNS = ['status', 'billing'];

/* ---------- scalars ---------- */
function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function arr(v) { return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
function intOrNull(v) { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? n : null; }
function intNonNeg(v) { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; }
function instant(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? { iso: new Date(ms).toISOString(), ms } : null;
}
function verif(v) { return VERIF_STATUS.has(v) ? v : 'none'; }

/* ------------------------------------------------------------------ Artist */

export function mapArtistRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const stageName = str(src?.stage_name);
  const userLegacyId = src?.user_id != null ? String(src.user_id) : null;
  if (!stageName) return { ok: false, reason: 'missing-stage_name', legacyId, userLegacyId };
  if (!userLegacyId) return { ok: false, reason: 'missing-user', legacyId, userLegacyId };

  const notes = [];
  if (src?.verification_type != null) notes.push('verification_type dropped (no column)');
  if (src?.account_status != null && src.account_status !== 'active') {
    notes.push(`account_status=${src.account_status} folded into verification_status`);
  }
  let vs = verif(src?.verification_status);
  if (src?.account_status === 'suspended') vs = 'suspended';

  const keepUuid = isUuid(legacyId);
  const createdAt = instant(src?.created_date ?? src?.created_at);

  const row = {
    stage_name: stageName,
    real_name: str(src?.real_name),
    bio: str(src?.bio),
    city: str(src?.city),
    genres: arr(src?.genres),
    photo_path: str(src?.photo_url) ?? str(src?.photo_path),
    cover_path: str(src?.cover_url) ?? str(src?.cover_path),
    social_links: obj(src?.social_links),
    sample_links: arr(src?.sample_links),
    verification_status: vs,
    admin_feedback: str(src?.admin_feedback),
    follower_count: intNonNeg(src?.follower_count),
  };

  return {
    ok: true, kind: 'artist', legacyId, keepUuid,
    rowId: keepUuid ? legacyId.toLowerCase() : null,
    userLegacyId,
    createdAt: createdAt ? createdAt.iso : null,
    createdMs: createdAt ? createdAt.ms : 0,
    row, notes,
  };
}

/* --------------------------------------------------------- PromoterProfile */

export function mapPromoterRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const org = str(src?.organization_name);
  const userLegacyId = src?.user_id != null ? String(src.user_id) : null;
  if (!org) return { ok: false, reason: 'missing-organization_name', legacyId, userLegacyId };
  if (!userLegacyId) return { ok: false, reason: 'missing-user', legacyId, userLegacyId };

  const notes = [];
  if (src?.photo_url != null || src?.photo_path != null) {
    notes.push('photo_url dropped (no promoter_profiles column — schema gap)');
  }
  const keepUuid = isUuid(legacyId);
  const createdAt = instant(src?.created_date ?? src?.created_at);

  const row = {
    organization_name: org,
    bio: str(src?.bio),
    city: str(src?.city),
    contact_email: str(src?.contact_email),
    contact_phone: str(src?.contact_phone),
    website: str(src?.website),
    social_links: obj(src?.social_links),
    verification_status: verif(src?.verification_status),
    admin_feedback: str(src?.admin_feedback),
  };

  return {
    ok: true, kind: 'promoter', legacyId, keepUuid,
    rowId: keepUuid ? legacyId.toLowerCase() : null,
    userLegacyId,
    createdAt: createdAt ? createdAt.iso : null,
    createdMs: createdAt ? createdAt.ms : 0,
    row, notes,
  };
}

/* ------------------------------------------------------------ StaffProfile */

export function mapStaffRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const fullName = str(src?.full_name);
  const userLegacyId = src?.user_id != null ? String(src.user_id) : null;
  if (!fullName) return { ok: false, reason: 'missing-full_name', legacyId, userLegacyId };
  if (!userLegacyId) return { ok: false, reason: 'missing-user', legacyId, userLegacyId };

  const keepUuid = isUuid(legacyId);
  const createdAt = instant(src?.created_date ?? src?.created_at);
  const approvedAt = instant(src?.approved_at);
  const assoc = ASSOC_STATUS.has(src?.association_status) ? src.association_status : 'none';

  const row = {
    full_name: fullName,
    bio: str(src?.bio),
    experience_years: intOrNull(src?.experience_years),
    specialties: arr(src?.specialties),
    city: str(src?.city),
    photo_path: str(src?.photo_url) ?? str(src?.photo_path),
    association_status: assoc,
    verification_status: verif(src?.verification_status),
    admin_feedback: str(src?.admin_feedback),
  };

  return {
    ok: true, kind: 'staff', legacyId, keepUuid,
    rowId: keepUuid ? legacyId.toLowerCase() : null,
    userLegacyId,
    venueLegacyId: src?.venue_id != null ? String(src.venue_id) : null,
    approvedByLegacyId: src?.approved_by != null ? String(src.approved_by) : null,
    approvedAt: approvedAt ? approvedAt.iso : null,
    createdAt: createdAt ? createdAt.iso : null,
    createdMs: createdAt ? createdAt.ms : 0,
    row, notes: [],
  };
}

/* ---------------------------------------------------------- EventArtist link */

export function mapEventArtistRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const eventLegacyId = src?.event_id != null ? String(src.event_id) : null;
  const artistLegacyId = src?.artist_id != null ? String(src.artist_id) : null;
  if (!eventLegacyId) return { ok: false, reason: 'missing-event', legacyId };
  if (!artistLegacyId) return { ok: false, reason: 'missing-artist', legacyId };

  const notes = [];
  if (src?.role != null && !EA_BILLING.has(src.role)) {
    notes.push(`role=${src.role} not an ea_billing value — billing takes its default`);
  }
  const keepUuid = isUuid(legacyId);
  const createdAt = instant(src?.created_date ?? src?.created_at);
  const requestedAt = instant(src?.requested_at);
  const respondedAt = instant(src?.responded_at);

  const row = {
    status: EA_STATUS.has(src?.status) ? src.status : 'pending',
    billing: EA_BILLING.has(src?.role) ? src.role : 'support',
  };

  return {
    ok: true, kind: 'event_artist', legacyId, keepUuid,
    rowId: keepUuid ? legacyId.toLowerCase() : null,
    eventLegacyId, artistLegacyId,
    requestedByLegacyId: src?.created_by_id != null ? String(src.created_by_id)
      : (src?.requested_by != null ? String(src.requested_by) : null),
    requestedAt: requestedAt ? requestedAt.iso : null,
    respondedAt: respondedAt ? respondedAt.iso : null,
    createdAt: createdAt ? createdAt.iso : null,
    createdMs: createdAt ? createdAt.ms : 0,
    row, notes,
  };
}

/* ------------------------------------------------------------------ engines */

/** Generic profile engine for artists / promoter_profiles. */
async function migrateProfileOne(admin, plan, table, columns, { apply, authIdIndex, seenUsers }) {
  const notes = [...plan.notes];
  const userId = authIdIndex.get(String(plan.userLegacyId).toLowerCase()) ?? null;
  if (!userId) {
    return {
      kind: plan.kind, legacyId: plan.legacyId, rowId: null, action: 'skipped(user-unresolved)',
      changed: [], notes: [`user ${plan.userLegacyId} not migrated (run Step 5) — profile NOT created`],
    };
  }
  if (seenUsers.has(userId)) {
    return {
      kind: plan.kind, legacyId: plan.legacyId, rowId: null, action: 'skipped(duplicate-user)',
      changed: [], notes: [`another ${plan.kind} row already migrated for user ${userId} — unique(user_id)`],
    };
  }
  seenUsers.add(userId);

  const target = { ...plan.row, user_id: userId };

  let existing = null;
  if (plan.rowId) {
    const { data, error } = await admin.from(table).select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`${table}.select(${plan.rowId}): ${error.message}`);
    existing = data;
  }
  if (!existing) {
    const { data, error } = await admin.from(table).select('*').eq('user_id', userId).maybeSingle();
    if (error) throw new Error(`${table}.select(user ${userId}): ${error.message}`);
    existing = data;
    if (existing && !plan.rowId) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on user_id`);
  }

  const changed = existing
    ? columns.filter((k) => !sameValue(existing[k], target[k]))
    : columns.slice();

  if (existing && plan.createdAt && !instantEq(existing.created_at, plan.createdAt)) {
    notes.push(`created_at drift: db ${existing.created_at} vs export ${plan.createdAt} (left as-is)`);
  }

  let rowId = existing?.id ?? plan.rowId ?? null;
  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { ...target };
      if (plan.rowId) insert.id = plan.rowId;
      if (plan.createdAt) insert.created_at = plan.createdAt;
      const { data, error } = await admin.from(table).insert(insert).select('id').single();
      if (error) throw new Error(`${table}.insert(user ${userId}): ${error.message}`);
      rowId = data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from(table).update(patch).eq('id', existing.id);
      if (error) throw new Error(`${table}.update(${existing.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }
  return { kind: plan.kind, legacyId: plan.legacyId, rowId, action, changed, userId, notes };
}

export const migrateArtistOne = (admin, plan, opts) =>
  migrateProfileOne(admin, plan, 'artists', ARTIST_COLUMNS, opts);
export const migratePromoterOne = (admin, plan, opts) =>
  migrateProfileOne(admin, plan, 'promoter_profiles', PROMOTER_COLUMNS, opts);

function instantEq(a, b) {
  const x = a == null || a === '' ? null : Date.parse(a);
  const y = b == null || b === '' ? null : Date.parse(b);
  return x === y;
}

export async function migrateStaffOne(admin, plan, { apply, authIdIndex, venueIds, seenUsers }) {
  const notes = [];
  const userId = authIdIndex.get(String(plan.userLegacyId).toLowerCase()) ?? null;
  if (!userId) {
    return {
      kind: 'staff', legacyId: plan.legacyId, rowId: null, action: 'skipped(user-unresolved)',
      changed: [], notes: [`user ${plan.userLegacyId} not migrated (run Step 5) — profile NOT created`],
    };
  }
  if (seenUsers.has(userId)) {
    return {
      kind: 'staff', legacyId: plan.legacyId, rowId: null, action: 'skipped(duplicate-user)',
      changed: [], notes: [`another staff row already migrated for user ${userId} — unique(user_id)`],
    };
  }
  seenUsers.add(userId);

  // venue_id — resolve against migrated venues; unresolved → null + downgrade
  let venueId = null;
  const target = { ...plan.row, user_id: userId };
  if (plan.venueLegacyId) {
    venueId = venueIds.has(String(plan.venueLegacyId).toLowerCase())
      ? String(plan.venueLegacyId).toLowerCase() : null;
    if (!venueId) {
      notes.push(`venue ${plan.venueLegacyId} not migrated — venue_id null` +
        (target.association_status !== 'none' ? `, association ${target.association_status}→none` : ''));
      if (target.association_status !== 'none') target.association_status = 'none';
    }
  }
  target.venue_id = venueId;

  // approved_by — resolve; unresolved → null. approved_at preserved on insert.
  let approvedBy = null;
  if (plan.approvedByLegacyId) {
    approvedBy = authIdIndex.get(String(plan.approvedByLegacyId).toLowerCase()) ?? null;
    if (!approvedBy) notes.push(`approved_by ${plan.approvedByLegacyId} not migrated — set null`);
  }
  // approved_by / approved_at only make sense for an approved association
  const wantApprovalFields = target.association_status === 'approved' && venueId;

  let existing = null;
  if (plan.rowId) {
    const { data, error } = await admin.from('staff_profiles').select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`staff_profiles.select(${plan.rowId}): ${error.message}`);
    existing = data;
  }
  if (!existing) {
    const { data, error } = await admin.from('staff_profiles').select('*').eq('user_id', userId).maybeSingle();
    if (error) throw new Error(`staff_profiles.select(user ${userId}): ${error.message}`);
    existing = data;
    if (existing && !plan.rowId) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on user_id`);
  }

  const cols = [...STAFF_COLUMNS, 'venue_id'];
  const changed = existing
    ? cols.filter((k) => !sameValue(existing[k], target[k]))
    : cols.slice();

  let rowId = existing?.id ?? plan.rowId ?? null;
  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { ...target };
      if (plan.rowId) insert.id = plan.rowId;
      if (plan.createdAt) insert.created_at = plan.createdAt;
      if (wantApprovalFields) {
        insert.approved_by = approvedBy;
        insert.approved_at = plan.approvedAt;
      }
      const { data, error } = await admin.from('staff_profiles').insert(insert).select('id').single();
      if (error) throw new Error(`staff_profiles.insert(user ${userId}): ${error.message}`);
      rowId = data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from('staff_profiles').update(patch).eq('id', existing.id);
      if (error) throw new Error(`staff_profiles.update(${existing.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }
  return { kind: 'staff', legacyId: plan.legacyId, rowId, action, changed, userId, venueId, notes };
}

export async function migrateEventArtistOne(admin, plan, { apply, eventIds, artistIds, authIdIndex, seenPairs }) {
  const notes = [...plan.notes];
  const eventId = eventIds.has(String(plan.eventLegacyId).toLowerCase())
    ? String(plan.eventLegacyId).toLowerCase() : null;
  if (!eventId) {
    return {
      kind: 'event_artist', legacyId: plan.legacyId, rowId: null, action: 'skipped(event-unresolved)',
      changed: [], notes: [`event ${plan.eventLegacyId} not migrated (run Step 8) — link NOT created`],
    };
  }
  const artistId = artistIds.get(String(plan.artistLegacyId).toLowerCase()) ?? null;
  if (!artistId) {
    return {
      kind: 'event_artist', legacyId: plan.legacyId, rowId: null, action: 'skipped(artist-unresolved)',
      changed: [], notes: [`artist ${plan.artistLegacyId} not migrated / skipped — link NOT created`],
    };
  }
  const pairKey = `${eventId}::${artistId}`;
  if (seenPairs.has(pairKey)) {
    return {
      kind: 'event_artist', legacyId: plan.legacyId, rowId: null, action: 'skipped(duplicate-pair)',
      changed: [], notes: [`another link already migrated for (event ${eventId}, artist ${artistId}) — unique`],
    };
  }
  seenPairs.add(pairKey);

  let requestedBy = null;
  if (plan.requestedByLegacyId) {
    requestedBy = authIdIndex.get(String(plan.requestedByLegacyId).toLowerCase()) ?? null;
    if (!requestedBy) notes.push(`requested_by ${plan.requestedByLegacyId} not migrated — set null`);
  }

  const target = { ...plan.row, event_id: eventId, artist_id: artistId };

  let existing = null;
  if (plan.rowId) {
    const { data, error } = await admin.from('event_artists').select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`event_artists.select(${plan.rowId}): ${error.message}`);
    existing = data;
  }
  if (!existing) {
    const { data, error } = await admin.from('event_artists').select('*')
      .eq('event_id', eventId).eq('artist_id', artistId).maybeSingle();
    if (error) throw new Error(`event_artists.select(pair): ${error.message}`);
    existing = data;
    if (existing && !plan.rowId) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on (event, artist)`);
  }

  const changed = existing
    ? EVENT_ARTIST_COLUMNS.filter((k) => !sameValue(existing[k], target[k]))
    : EVENT_ARTIST_COLUMNS.slice();

  let rowId = existing?.id ?? plan.rowId ?? null;
  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { ...target, requested_by: requestedBy };
      if (plan.rowId) insert.id = plan.rowId;
      if (plan.createdAt) insert.created_at = plan.createdAt;
      if (plan.requestedAt) insert.requested_at = plan.requestedAt;
      if (plan.respondedAt) insert.responded_at = plan.respondedAt;
      const { data, error } = await admin.from('event_artists').insert(insert).select('id').single();
      if (error) throw new Error(`event_artists.insert(pair): ${error.message}`);
      rowId = data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      const { error } = await admin.from('event_artists').update(patch).eq('id', existing.id);
      if (error) throw new Error(`event_artists.update(${existing.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }
  return { kind: 'event_artist', legacyId: plan.legacyId, rowId, action, changed, eventId, artistId, notes };
}

/* --------------------------------------------------------------- pre-flight */

/** Sort a batch newest-first so the dedup engines keep the newest row per key. */
export function newestFirst(plans) {
  return [...plans].sort((a, b) => (b.createdMs ?? 0) - (a.createdMs ?? 0));
}

export function analyzeArtistsExport({ artists = [], promoters = [], staff = [], eventArtists = [] } = {}, ctx = {}) {
  const { authIdIndex, venueIds, eventIds } = ctx;
  const scan = (list, mapFn, resolveExtra) => {
    const unmappable = [];
    const remapped = [];
    const missingUser = [];
    const missingParent = [];
    const byId = new Map();
    const byKey = new Map();
    let mappable = 0;
    for (const src of Array.isArray(list) ? list : []) {
      const m = mapFn(src);
      if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
      mappable += 1;
      if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
      if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
      if (authIdIndex && m.userLegacyId && !authIdIndex.get(String(m.userLegacyId).toLowerCase())) {
        missingUser.push({ legacyId: m.legacyId, userLegacyId: m.userLegacyId });
      } else if (authIdIndex && m.userLegacyId) {
        const uid = authIdIndex.get(String(m.userLegacyId).toLowerCase());
        byKey.set(uid, (byKey.get(uid) ?? 0) + 1);
      }
      if (resolveExtra) resolveExtra(m, missingParent);
    }
    return {
      count: Array.isArray(list) ? list.length : 0,
      mappable,
      unmappable,
      remapped,
      missingUser,
      missingParent,
      duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
      duplicateUsers: [...byKey.entries()].filter(([, n]) => n > 1).map(([user, count]) => ({ user, count })),
    };
  };

  return {
    version: ARTIST_MIGRATION_VERSION,
    artists: scan(artists, mapArtistRow),
    promoters: scan(promoters, mapPromoterRow),
    staff: scan(staff, mapStaffRow, (m, miss) => {
      if (venueIds && m.venueLegacyId && !venueIds.has(String(m.venueLegacyId).toLowerCase())) {
        miss.push({ legacyId: m.legacyId, kind: 'venue', ref: m.venueLegacyId });
      }
    }),
    eventArtists: scan(eventArtists, mapEventArtistRow, (m, miss) => {
      if (eventIds && !eventIds.has(String(m.eventLegacyId).toLowerCase())) {
        miss.push({ legacyId: m.legacyId, kind: 'event', ref: m.eventLegacyId });
      }
    }),
  };
}

/* --------------------------------------------------------------- id loaders */

async function loadIdColumn(admin, table, extra) {
  const out = extra === 'artist' ? new Map() : new Set();
  for (let from = 0; ; from += 1000) {
    const sel = extra === 'artist' ? 'id, user_id' : 'id';
    const { data, error } = await admin.from(table).select(sel).range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) {
      if (extra === 'artist') out.set(String(r.id).toLowerCase(), String(r.id));
      else out.add(String(r.id).toLowerCase());
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}
export const loadEventIds = (admin) => loadIdColumn(admin, 'events');
export const loadArtistIds = (admin) => loadIdColumn(admin, 'artists', 'artist');
export const loadStaffProfileIds = (admin) => loadIdColumn(admin, 'staff_profiles');
