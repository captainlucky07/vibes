/**
 * Phase 1 Step 12 — CHECK-INS-domain migration.
 *
 * Prereqs: Step 5 (users), Step 7 (venues), Step 8 (events).
 *
 * Base44 `CheckIn` → `public.check_ins` (0010). The Supabase table keeps the
 * same denormalised `user_name` / `venue_name`, so mapping is close to 1:1:
 *   - `user_id`  -> resolved via the Step-5 auth-id index. Unresolved ->
 *     `skipped(user-unresolved)`, reported.
 *   - `venue_id` -> resolved against migrated venues. `check_ins.venue_id` is
 *     NOT NULL with `on delete restrict`, so an unresolved venue ->
 *     `skipped(venue-unresolved)`, reported. NEVER a fabricated venue.
 *   - `event_id` -> resolved against migrated events; unresolved -> null + note
 *     (`on delete set null`).
 *   - `coins_awarded` is carried as a historical fact. It does NOT create a
 *     `reward_ledger` row — Step 5 already migrated the full balance as the
 *     opening ledger entry, so a new ledger row would double-count.
 *   - `checkin_local_day` is filled by a BEFORE-INSERT trigger from the venue's
 *     timezone — never set here.
 *   - The `check_ins_one_reward_per_day` partial unique index is respected: if
 *     inserting a reward-bearing check-in trips it, the row is re-inserted with
 *     `coins_awarded = 0` + a note (the coins are already in the opening balance).
 *   - `created_date` -> `created_at` preserved on INSERT.
 *
 * PURE mapping below; the engine takes an admin client. Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const CHECKIN_MIGRATION_VERSION = 'phase1-step12-checkins-v1';

const METHODS = new Set(['qr', 'geo', 'manual']);

/** `public.check_ins` columns this migration owns (FK cols / id / timestamps / trigger col excluded). */
export const CHECKIN_COLUMNS = [
  'user_name', 'venue_name', 'verified', 'method', 'lat', 'lng', 'coins_awarded',
];

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
function intNonNeg(v) { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; }
function instant(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? { iso: new Date(ms).toISOString(), ms } : null;
}
export function instantEq(a, b) {
  const x = a == null || a === '' ? null : Date.parse(a);
  const y = b == null || b === '' ? null : Date.parse(b);
  return x === y;
}

/** Map one Base44 CheckIn record → the Supabase column values. Pure. */
export function mapCheckInRow(src) {
  const legacyId = src?.id != null ? String(src.id) : null;
  const userLegacyId = src?.user_id != null ? String(src.user_id) : null;
  const venueLegacyId = src?.venue_id != null ? String(src.venue_id) : null;
  if (!userLegacyId) return { ok: false, reason: 'missing-user', legacyId };
  if (!venueLegacyId) return { ok: false, reason: 'missing-venue', legacyId };

  const keepUuid = isUuid(legacyId);
  const createdAt = instant(src?.created_date ?? src?.created_at);
  const lat = num(src?.lat);
  const lng = num(src?.lng);

  const row = {
    user_name: str(src?.user_name),
    venue_name: str(src?.venue_name),
    verified: src?.verified === true,
    method: METHODS.has(src?.method) ? src.method : 'manual',
    lat: lat !== null && lat >= -90 && lat <= 90 ? lat : null,
    lng: lng !== null && lng >= -180 && lng <= 180 ? lng : null,
    coins_awarded: intNonNeg(src?.coins_awarded),
  };

  return {
    ok: true,
    legacyId,
    keepUuid,
    rowId: keepUuid ? legacyId.toLowerCase() : null,
    userLegacyId,
    venueLegacyId,
    eventLegacyId: src?.event_id != null ? String(src.event_id) : null,
    createdAt: createdAt ? createdAt.iso : null,
    createdMs: createdAt ? createdAt.ms : 0,
    row,
  };
}

/**
 * @param {object} admin  service-role client
 * @param {object} plan   a mapCheckInRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map, venueIds:Set, eventIds:Set }} opts
 */
export async function migrateCheckInOne(admin, plan, { apply, authIdIndex, venueIds, eventIds }) {
  const notes = [];

  const userId = authIdIndex.get(String(plan.userLegacyId).toLowerCase()) ?? null;
  if (!userId) {
    return {
      kind: 'checkin', legacyId: plan.legacyId, rowId: null, action: 'skipped(user-unresolved)',
      changed: [], notes: [`user ${plan.userLegacyId} not migrated (run Step 5) — check-in NOT created`],
    };
  }
  const venueId = venueIds.has(String(plan.venueLegacyId).toLowerCase())
    ? String(plan.venueLegacyId).toLowerCase() : null;
  if (!venueId) {
    return {
      kind: 'checkin', legacyId: plan.legacyId, rowId: null, action: 'skipped(venue-unresolved)',
      changed: [], notes: [`venue ${plan.venueLegacyId} not migrated (run Step 7) — check-in NOT created`],
    };
  }
  let eventId = null;
  if (plan.eventLegacyId) {
    eventId = eventIds.has(String(plan.eventLegacyId).toLowerCase())
      ? String(plan.eventLegacyId).toLowerCase() : null;
    if (!eventId) notes.push(`event ${plan.eventLegacyId} not migrated — event_id null`);
  }

  const target = { ...plan.row, user_id: userId, venue_id: venueId, event_id: eventId };
  const cols = [...CHECKIN_COLUMNS, 'event_id'];

  let existing = null;
  if (plan.rowId) {
    // preserved UUID — the only identity that matters. Not found → a new row.
    const { data, error } = await admin.from('check_ins').select('*').eq('id', plan.rowId).maybeSingle();
    if (error) throw new Error(`check_ins.select(${plan.rowId}): ${error.message}`);
    existing = data;
  } else {
    // non-UUID legacy id — best-effort match on (user, venue, created_at)
    let q = admin.from('check_ins').select('*').eq('user_id', userId).eq('venue_id', venueId);
    if (plan.createdAt) q = q.eq('created_at', plan.createdAt);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) throw new Error(`check_ins.select(fallback): ${error.message}`);
    existing = data;
    if (existing) notes.push(`legacy id ${plan.legacyId} not a UUID — keyed on (user, venue, created_at)`);
  }

  // A reward-bearing row that a prior run zeroed — because another check-in
  // already holds the (user, venue, local-day) reward slot — must STAY zeroed.
  // The coins are already in the Step-5 opening balance; bumping it back to the
  // export value here would trip `check_ins_one_reward_per_day` on UPDATE.
  if (existing && existing.coins_awarded === 0 && target.coins_awarded > 0 && existing.checkin_local_day) {
    const { data: sibling } = await admin.from('check_ins').select('id')
      .eq('user_id', userId).eq('venue_id', venueId)
      .eq('checkin_local_day', existing.checkin_local_day)
      .gt('coins_awarded', 0).neq('id', existing.id)
      .limit(1).maybeSingle();
    if (sibling) {
      target.coins_awarded = 0;
      notes.push('daily-reward duplicate — coins_awarded stays 0 (reward already in the opening balance)');
    }
  }

  const changed = existing ? cols.filter((k) => !sameValue(existing[k], target[k])) : cols.slice();

  if (existing && plan.createdAt && !instantEq(existing.created_at, plan.createdAt)) {
    notes.push(`created_at drift: db ${existing.created_at} vs export ${plan.createdAt} (left as-is)`);
  }

  let rowId = existing?.id ?? plan.rowId ?? null;
  let coinsAwarded = target.coins_awarded;
  let action;
  if (!existing) {
    action = apply ? 'created' : 'would-create';
    if (apply) {
      const insert = { ...target };
      if (plan.rowId) insert.id = plan.rowId;
      if (plan.createdAt) insert.created_at = plan.createdAt;

      let res = await admin.from('check_ins').insert(insert).select('id').single();
      if (res.error && coinsAwarded > 0
        && (res.error.code === '23505' || /duplicate key value|unique/i.test(res.error.message ?? ''))) {
        // another reward-bearing check-in already exists for (user, venue, day) —
        // migrate this one as non-rewarding (the coins are already in the balance)
        notes.push('daily-reward duplicate — coins_awarded zeroed on this row');
        coinsAwarded = 0;
        res = await admin.from('check_ins').insert({ ...insert, coins_awarded: 0 }).select('id').single();
      }
      if (res.error) throw new Error(`check_ins.insert(${plan.legacyId}): ${res.error.message}`);
      rowId = res.data.id;
      if (!plan.rowId) notes.push(`generated id ${rowId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = target[k];
      let { error } = await admin.from('check_ins').update(patch).eq('id', existing.id);
      if (error && 'coins_awarded' in patch
        && (error.code === '23505' || /duplicate key value|unique/i.test(error.message ?? ''))) {
        // bumping this row's coins would collide with the row that owns the
        // (user, venue, day) reward slot — keep it non-rewarding.
        notes.push('daily-reward duplicate — coins_awarded stays 0 on this row');
        coinsAwarded = 0;
        delete patch.coins_awarded;
        if (Object.keys(patch).length) {
          ({ error } = await admin.from('check_ins').update(patch).eq('id', existing.id));
        } else { error = null; action = 'unchanged'; }
      }
      if (error) throw new Error(`check_ins.update(${existing.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }

  return { kind: 'checkin', legacyId: plan.legacyId, rowId, action, changed, userId, venueId, eventId, coinsAwarded, notes };
}

/** Pre-flight. No side effects. */
export function analyzeCheckIns(list, ctx = {}) {
  const rows = Array.isArray(list) ? list : [];
  const unmappable = [];
  const remapped = [];
  const missingUser = [];
  const missingVenue = [];
  const missingEvent = [];
  const byId = new Map();
  let mappable = 0;
  let rewardBearing = 0;

  for (const src of rows) {
    const m = mapCheckInRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    if (m.row.coins_awarded > 0) rewardBearing += 1;
    if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
    if (ctx.authIdIndex && !ctx.authIdIndex.get(String(m.userLegacyId).toLowerCase())) {
      missingUser.push({ legacyId: m.legacyId, userLegacyId: m.userLegacyId });
    }
    if (ctx.venueIds && !ctx.venueIds.has(String(m.venueLegacyId).toLowerCase())) {
      missingVenue.push({ legacyId: m.legacyId, venueLegacyId: m.venueLegacyId });
    }
    if (ctx.eventIds && m.eventLegacyId && !ctx.eventIds.has(String(m.eventLegacyId).toLowerCase())) {
      missingEvent.push({ legacyId: m.legacyId, eventLegacyId: m.eventLegacyId });
    }
  }

  return {
    version: CHECKIN_MIGRATION_VERSION,
    count: rows.length,
    mappable,
    rewardBearing,
    unmappable,
    remapped,
    missingUser,
    missingVenue,
    missingEvent,
    duplicateIds: [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count })),
  };
}
