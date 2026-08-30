/**
 * Phase 1 Step 7 — VENUES-domain migration.
 *
 * Base44 model: a `Venue` has an `owner_id` (a user). Supabase model:
 * `venues.business_id` → `business_members` → user. So this migration, running
 * as the service role, must also land the minimal `businesses` +
 * `business_members` rows a venue needs — `public.businesses` has no client
 * INSERT policy, and `venues.business_id` is NOT NULL. Nothing else about the
 * businesses domain is migrated.
 *
 * It:
 *   - resolves each venue's Base44 `owner_id` to the EXISTING Step-5 auth id
 *     (by id, or `app_metadata.legacy_base44_id`); an unresolved owner → skipped
 *   - gets-or-creates ONE synthesized business per owner ("one business → many
 *     venues"); the caller is made a `business_owner` member
 *   - preserves the Base44 venue id as `venues.id` when it is a UUID; otherwise
 *     generates one and reports the remap
 *   - is value-idempotent: a re-run computes an empty change set and writes nothing
 *
 * PURE mapping below (no network); the engine takes an admin client.
 * Server-only Node CLI.
 */
import { isUuid } from './mapping.mjs';
import { sameValue } from './profiles.mjs';

export const VENUE_MIGRATION_VERSION = 'phase1-step7-venues-v1';

/** enum public.venue_type */
const VENUE_TYPES = new Set(['club', 'lounge', 'restaurant', 'bar']);
/** venues.subscription_tier CHECK */
const VENUE_TIERS = new Set(['free', 'pro', 'premium']);

/**
 * The `public.venues` columns this migration owns. Excludes `id` /
 * `business_id` / timestamps (server-owned / relationship).
 */
export const VENUE_COLUMNS = [
  'name', 'type', 'city', 'address', 'lat', 'lng', 'timezone', 'description',
  'logo_path', 'cover_path', 'photos', 'music_genres', 'hours', 'phone', 'email',
  'social_links', 'vibe_score', 'follower_count', 'verified', 'verification_type',
  'featured', 'subscription_tier',
];

function str(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
function arr(v) { return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
function intNonNeg(v) { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; }

/** Map one Base44 venue record → the Supabase venue column values. Pure. */
export function mapVenueRow(src) {
  const name = str(src?.name);
  const city = str(src?.city);
  const legacyId = src?.id != null ? String(src.id) : null;
  const ownerLegacyId = src?.owner_id != null ? String(src.owner_id) : null;

  if (!name) return { ok: false, reason: 'missing-name', legacyId, ownerLegacyId };
  if (!city) return { ok: false, reason: 'missing-city', legacyId, ownerLegacyId };
  if (!ownerLegacyId) return { ok: false, reason: 'missing-owner', legacyId, ownerLegacyId };

  const keepUuid = isUuid(legacyId);

  const venue = {
    name,
    type: VENUE_TYPES.has(src?.type) ? src.type : 'club',
    city,
    address: str(src?.address),
    lat: (() => { const n = num(src?.lat); return n !== null && n >= -90 && n <= 90 ? n : null; })(),
    lng: (() => { const n = num(src?.lng); return n !== null && n >= -180 && n <= 180 ? n : null; })(),
    timezone: str(src?.timezone) ?? 'Africa/Johannesburg',
    description: str(src?.description),
    logo_path: str(src?.logo_url) ?? str(src?.logo_path),
    cover_path: str(src?.cover_url) ?? str(src?.cover_path),
    photos: arr(src?.photos),
    music_genres: arr(src?.music_genres),
    hours: obj(src?.hours),
    phone: str(src?.phone),
    email: str(src?.email),
    social_links: obj(src?.social_links),
    vibe_score: intNonNeg(src?.vibe_score),
    follower_count: intNonNeg(src?.follower_count),
    verified: src?.verified === true,
    verification_type: str(src?.verification_type),
    featured: src?.featured === true,
    subscription_tier: VENUE_TIERS.has(src?.subscription_tier) ? src.subscription_tier : 'free',
  };

  return {
    ok: true,
    legacyId,
    keepUuid,
    venueId: keepUuid ? legacyId.toLowerCase() : null, // null → generated at load
    ownerLegacyId,
    venue,
  };
}

/** Resolve a Base44 owner id → Supabase auth id via the Step-5 index. */
export function resolveOwner(ownerLegacyId, authIdIndex) {
  if (!ownerLegacyId) return null;
  return authIdIndex.get(String(ownerLegacyId).toLowerCase()) ?? null;
}

/**
 * @param {object} admin        service-role client
 * @param {object} plan         a mapVenueRow(...) result (ok:true)
 * @param {{ apply:boolean, authIdIndex:Map, businessByOwner:Map }} opts
 *        `businessByOwner` is a per-run cache: ownerAuthId → businessId
 */
export async function migrateVenueOne(admin, plan, { apply, authIdIndex, businessByOwner }) {
  const notes = [];
  const ownerAuthId = resolveOwner(plan.ownerLegacyId, authIdIndex);
  if (!ownerAuthId) {
    return {
      legacyId: plan.legacyId, venueId: null, action: 'skipped(owner-unresolved)',
      changed: [], ownerAuthId: null, businessId: null,
      notes: [`owner ${plan.ownerLegacyId} has no migrated auth.users row (run Step 5 first)`],
    };
  }

  // ---- get-or-create the owner's business --------------------------------
  let businessId = businessByOwner.get(ownerAuthId) ?? null;
  if (!businessId) {
    const { data: existing, error: exErr } = await admin
      .from('business_members')
      .select('business_id')
      .eq('user_id', ownerAuthId)
      .eq('role', 'business_owner')
      .limit(1)
      .maybeSingle();
    if (exErr) throw new Error(`business_members.select(${ownerAuthId}): ${exErr.message}`);

    if (existing) {
      businessId = existing.business_id;
    } else if (apply) {
      const { data: biz, error: bErr } = await admin
        .from('businesses')
        .insert({ legal_name: plan.venue.name, business_type: plan.venue.type })
        .select('id')
        .single();
      if (bErr) throw new Error(`businesses.insert(${plan.venue.name}): ${bErr.message}`);
      businessId = biz.id;
      const { error: bmErr } = await admin
        .from('business_members')
        .insert({ business_id: businessId, user_id: ownerAuthId, role: 'business_owner' });
      if (bmErr) throw new Error(`business_members.insert(${ownerAuthId}): ${bmErr.message}`);
      notes.push('synthesized a business + business_owner membership');
    } else {
      notes.push('would synthesize a business + business_owner membership');
    }
    if (businessId) businessByOwner.set(ownerAuthId, businessId);
  }

  // ---- locate the venue (by preserved UUID, else by business+name) -------
  let existingVenue = null;
  if (plan.venueId) {
    const { data, error } = await admin.from('venues').select('*').eq('id', plan.venueId).maybeSingle();
    if (error) throw new Error(`venues.select(${plan.venueId}): ${error.message}`);
    existingVenue = data;
  } else if (businessId) {
    const { data, error } = await admin
      .from('venues').select('*').eq('business_id', businessId).eq('name', plan.venue.name).limit(1).maybeSingle();
    if (error) throw new Error(`venues.select(${plan.venue.name}): ${error.message}`);
    existingVenue = data;
    notes.push(`legacy id ${plan.legacyId} is not a UUID — keyed on (business, name)`);
  }

  const changed = existingVenue
    ? VENUE_COLUMNS.filter((k) => !sameValue(existingVenue[k], plan.venue[k]))
    : VENUE_COLUMNS.slice();

  let venueId = existingVenue?.id ?? plan.venueId ?? null;
  let action;
  if (!existingVenue) {
    action = apply ? 'created' : 'would-create';
    if (apply && businessId) {
      const insert = { ...plan.venue, business_id: businessId };
      if (plan.venueId) insert.id = plan.venueId;
      const { data, error } = await admin.from('venues').insert(insert).select('id').single();
      if (error) throw new Error(`venues.insert(${plan.venue.name}): ${error.message}`);
      venueId = data.id;
      if (!plan.venueId) notes.push(`generated venue id ${venueId} (legacy ${plan.legacyId})`);
    }
  } else if (changed.length) {
    action = apply ? 'updated' : 'would-update';
    if (apply) {
      const patch = {};
      for (const k of changed) patch[k] = plan.venue[k];
      const { error } = await admin.from('venues').update(patch).eq('id', existingVenue.id);
      if (error) throw new Error(`venues.update(${existingVenue.id}): ${error.message}`);
    }
  } else {
    action = 'unchanged';
  }

  return { legacyId: plan.legacyId, venueId, action, changed, ownerAuthId, businessId, notes };
}

/** Pre-flight over a whole venue export. No side effects. */
export function analyzeVenues(venues, authIdIndex) {
  const list = Array.isArray(venues) ? venues : [];
  const unmappable = [];
  const remapped = [];
  const missingOwner = [];
  const byId = new Map();
  let mappable = 0;

  for (const src of list) {
    const m = mapVenueRow(src);
    if (!m.ok) { unmappable.push({ legacyId: m.legacyId, reason: m.reason }); continue; }
    mappable += 1;
    if (!m.keepUuid) remapped.push({ legacyId: m.legacyId });
    if (m.legacyId) byId.set(m.legacyId, (byId.get(m.legacyId) ?? 0) + 1);
    if (authIdIndex && !resolveOwner(m.ownerLegacyId, authIdIndex)) {
      missingOwner.push({ legacyId: m.legacyId, ownerLegacyId: m.ownerLegacyId });
    }
  }

  const duplicateIds = [...byId.entries()].filter(([, n]) => n > 1).map(([id, count]) => ({ id, count }));

  return {
    base44VenueCount: list.length,
    mappableVenueCount: mappable,
    unmappable,
    remapped,
    missingOwner,
    duplicateIds,
    version: VENUE_MIGRATION_VERSION,
  };
}
