/**
 * Supabase provider for the Businesses domain — `BusinessApplication` CRUD
 * (Phase 1 Step 14B). Selected only when `VITE_BACKEND_businesses=supabase`
 * (staging). Production keeps the flag unset and stays on Base44;
 * `businesses/base44.ts` is unchanged.
 *
 * Data model: the fat Base44 `BusinessApplication` is split across
 *   - `public.businesses`            — identity (legal_name, business_type, logo, contact)
 *   - `public.business_members`      — the owner (`role = 'business_owner'`)
 *   - `public.business_applications` — the vetting workflow (status, feedback, venue link)
 * The Base44 `BusinessApplication.id` is preserved as `business_applications.id`
 * so `VerificationDocument.application_id` bridges straight to it later.
 *
 * Security model — relied on, never weakened:
 *   - `public.businesses` has NO client INSERT policy → `createBusinessApplication`
 *     goes through the `createBusinessApplication` Edge Function (verified caller,
 *     service role): it bootstraps `businesses` + the `business_owner` membership +
 *     the application atomically.
 *   - `business_applications_select` (0017): `is_admin() OR business_member_of(business_id)`
 *     — a normal caller only ever sees their own; an admin sees all.
 *   - `business_applications_update` (0017): admin, OR owner while
 *     `status IN ('draft','more_info')` (check allows `draft|submitted|more_info`).
 *   - `businesses_update` (0017): `business_member_of(id) = 'business_owner' OR is_admin()`;
 *     `guard_businesses` blocks `verification_status` for a non-privileged writer.
 * The browser only ever holds the anon key + the user's session.
 */
import { getSupabase } from '../_supabase';
import type { ListParams } from '../_shared';
import { toPublicUrl, toStoragePath } from '../storage/supabase';
import {
  type BusinessApplication,
  APP_STATUSES, APPLICATION_WRITE_FIELDS, BUSINESS_WRITE_FIELDS,
} from './types';

/** Embed the identity + the linked venue's city; one FK each, unambiguous. */
const SELECT = '*, businesses(legal_name, business_type, logo_path, contact_email), venues(city)';

const APP_STATUS = new Set<string>(APP_STATUSES);
const BUSINESS_FIELD = new Set<string>(BUSINESS_WRITE_FIELDS);
const APPLICATION_FIELD = new Set<string>(APPLICATION_WRITE_FIELDS);

/** `businesses` column name for a Base44-shaped business field. */
const BUSINESS_COLUMN: Record<string, string> = {
  business_name: 'legal_name',
  logo_url: 'logo_path',
};

/** Row (+ embeds) → the Base44 `BusinessApplication` shape components read. */
function toApp(row: Record<string, unknown> | null): BusinessApplication {
  const r = row ?? {};
  const biz = (r.businesses as Record<string, unknown> | null) ?? {};
  const venue = (r.venues as Record<string, unknown> | null) ?? {};
  const out: Record<string, unknown> = {
    ...r,
    id: String(r.id ?? ''),
    business_name: (biz.legal_name as string | undefined) ?? (r.business_name as string | undefined),
    business_type: (biz.business_type as string | undefined) ?? (r.business_type as string | undefined),
    logo_url: toPublicUrl(biz.logo_path) ?? toPublicUrl(r.logo_url),
    // the owner's login email lives in auth.users (not joinable client-side); the
    // business contact email is the closest identifier for the admin list.
    owner_email: (biz.contact_email as string | undefined) ?? (r.owner_email as string | undefined),
    city: (venue.city as string | undefined) ?? undefined,
    venue_id: (r.venue_id as string | undefined) ?? undefined,
    admin_feedback: (r.admin_feedback as string | undefined) ?? undefined,
    created_date: (r.created_at as string | undefined) ?? (r.created_date as string | undefined),
  };
  delete out.businesses;
  delete out.venues;
  delete out.reviewer_id; // suppressed — no consumer (Step 14B / D4)
  return out as BusinessApplication;
}

async function sessionUserId(): Promise<string | null> {
  const { data } = await getSupabase().auth.getUser();
  return data.user?.id ?? null;
}

/** Business ids the given user is a member of (RLS lets a user read their own). */
async function businessIdsForUser(userId: string): Promise<string[]> {
  const { data, error } = await getSupabase()
    .from('business_members').select('business_id').eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map((m) => m.business_id as string);
}

/* -------------------------------------------------------------------------- */
/*  list                                                                       */
/* -------------------------------------------------------------------------- */

export async function listBusinessApplications(params: ListParams = {}): Promise<BusinessApplication[]> {
  const { where = {}, sort, limit } = params;
  const { owner_id: ownerId, created_date: _cd, ...rest } = where as Record<string, unknown>;

  let q = getSupabase().from('business_applications').select(SELECT);

  if (ownerId != null) {
    const bizIds = await businessIdsForUser(String(ownerId));
    if (bizIds.length === 0) return [];
    q = q.in('business_id', bizIds);
  }
  for (const [k, v] of Object.entries(rest)) {
    q = q.eq(k, v as never);
  }
  if (sort) {
    const desc = sort.startsWith('-');
    const col = (desc ? sort.slice(1) : sort).replace(/^created_date$/, 'created_at');
    q = q.order(col, { ascending: !desc });
  }
  if (limit) q = q.limit(limit);

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(toApp);
}

/* -------------------------------------------------------------------------- */
/*  create — via the Edge Function (businesses has no client INSERT)           */
/* -------------------------------------------------------------------------- */

export async function createBusinessApplication(
  data: Partial<BusinessApplication>,
): Promise<BusinessApplication> {
  const { data: res, error } = await getSupabase()
    .functions.invoke<{ application?: unknown; error?: string }>(
      'createBusinessApplication',
      { body: data },
    );

  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.json();
        if (parsed && typeof parsed.error === 'string') message = parsed.error;
      } catch { /* keep transport message */ }
    }
    throw new Error(message);
  }
  if (res && typeof res.error === 'string') throw new Error(res.error);
  if (!res || !res.application) throw new Error('createBusinessApplication: unexpected response');
  return toApp(res.application as Record<string, unknown>);
}

/* -------------------------------------------------------------------------- */
/*  update — direct RLS'd writes, routed to the right table                    */
/* -------------------------------------------------------------------------- */

export async function updateBusinessApplication(
  id: string, data: Partial<BusinessApplication>,
): Promise<BusinessApplication> {
  const entries = Object.entries(data as Record<string, unknown>);
  const bizPatch: Record<string, unknown> = {};
  const appPatch: Record<string, unknown> = {};

  for (const [k, v] of entries) {
    if (BUSINESS_FIELD.has(k)) {
      const col = BUSINESS_COLUMN[k] ?? k;
      bizPatch[col] = col === 'logo_path' ? toStoragePath(v) : v;
      continue;
    }
    if (!APPLICATION_FIELD.has(k)) continue; // drop Base44-only fields (D2)
    if (k === 'reviewed_by') {
      // Base44 writes the literal 'admin'; Supabase wants the reviewer's uuid.
      appPatch.reviewer_id = v === 'admin' ? await sessionUserId() : v;
      continue;
    }
    if (k === 'status' && typeof v === 'string' && !APP_STATUS.has(v)) continue;
    if ((k === 'venue_id') && (v === '' || v === undefined)) { appPatch.venue_id = null; continue; }
    appPatch[k] = v;
  }

  const sb = getSupabase();

  // resolve the owning business id for the biz-fields write
  if (Object.keys(bizPatch).length) {
    const { data: appRow, error: aErr } = await sb
      .from('business_applications').select('business_id').eq('id', id).maybeSingle();
    if (aErr) throw aErr;
    if (!appRow) throw new Error('updateBusinessApplication: not found or not permitted');
    const { error: bErr } = await sb.from('businesses').update(bizPatch).eq('id', appRow.business_id);
    if (bErr) {
      if (/server-controlled/i.test(bErr.message)) throw new Error(`updateBusinessApplication: ${bErr.message}`);
      throw bErr;
    }
  }

  if (Object.keys(appPatch).length) {
    const { error: uErr } = await sb.from('business_applications').update(appPatch).eq('id', id);
    if (uErr) throw uErr;
  }

  const { data: fresh, error: fErr } = await sb
    .from('business_applications').select(SELECT).eq('id', id).maybeSingle();
  if (fErr) throw fErr;
  if (!fresh) throw new Error('updateBusinessApplication: not permitted (owner while draft/more_info, or admin)');
  return toApp(fresh);
}
