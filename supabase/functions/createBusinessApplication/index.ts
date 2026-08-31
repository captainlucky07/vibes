// Phase 1 Step 14B — sanctioned server-side path for a user to start a business
// application under Supabase.
//
// Why a function: `public.businesses` has NO client INSERT policy (RLS 0017),
// `business_members` INSERT needs an existing `business_owner`, and
// `business_applications.business_id` is NOT NULL. A client therefore cannot
// bootstrap the identity a `BusinessApplication` needs. This function, as the
// service role and after verifying the caller, does the whole bootstrap
// atomically: get-or-create the caller's business, ensure the owner membership,
// then create the application (preserving a caller-supplied Base44 UUID).
//
// Mirrors the Base44 `BusinessApplication.create` contract enough for the
// provider to map the result; it drops the Base44-only write-only fields
// (address / website / social_links / representative_* / license_number /
// category / cover_url / photos / owner_name) that have no live consumer.
//
// SECURITY: caller identity is `caller.id` from the verified token — a
// client-supplied `owner_id` / `owner_email` / `owner_name` / `reviewer_id` is
// never used. The service-role key never leaves this process.
//
// Deno runtime.

import { json, preflight } from '../_shared/http.ts';
import { envReady, resolveCaller, serviceClient } from '../_shared/auth.ts';
import { getOrCreateOwnedBusiness } from '../_shared/business.ts';

const SELECT = '*, businesses(legal_name, business_type, logo_path, contact_email), venues(city)';
const APP_STATUS = new Set([
  'draft', 'submitted', 'under_review', 'more_info', 'approved', 'rejected', 'suspended',
]);
const OPEN_APP = ['approved', 'rejected']; // an application NOT in these is "open"
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Base44 field → businesses column (descriptive identity fields only).
const BUSINESS_FIELDS: Record<string, string> = {
  business_name: 'legal_name',
  trading_name: 'trading_name',
  registration_number: 'registration_number',
  vat_number: 'vat_number',
  contact_email: 'contact_email',
  contact_phone: 'contact_phone',
  description: 'description',
  logo_url: 'logo_path',
};
const PUBLIC_MARKER = '/storage/v1/object/public/';
function toStoragePath(v: unknown): unknown {
  if (typeof v !== 'string' || !v) return v;
  const i = v.indexOf(PUBLIC_MARKER);
  if (i === -1) return v;
  const rest = v.slice(i + PUBLIC_MARKER.length).split(/[?#]/)[0];
  try { return decodeURIComponent(rest); } catch { return rest; }
}
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!envReady()) return json({ error: 'Server misconfigured' }, 500);

  try {
    // ---- 1. authenticate (verified token only) --------------------------
    const caller = await resolveCaller(req);
    if (!caller) return json({ error: 'Unauthorized' }, 401);

    // ---- 2. parse ----------------------------------------------------
    const body = await req.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid payload' }, 400);
    }
    const b = body as Record<string, unknown>;

    const admin = serviceClient();

    // ---- 3. get-or-create the caller's business + owner membership ----
    let businessId: string;
    let businessCreated: boolean;
    try {
      const r = await getOrCreateOwnedBusiness(admin, caller.id, {
        legalName: str(b.business_name), businessType: str(b.business_type),
      });
      businessId = r.businessId;
      businessCreated = r.created;
    } catch (e) {
      console.error('createBusinessApplication: bootstrap failed', e instanceof Error ? e.message : e);
      return json({ error: 'Could not start the application' }, 500);
    }

    // ---- 4. persist the descriptive identity fields ------------------
    // fresh business -> set all supplied fields; existing -> only fill gaps.
    const { data: bizNow } = await admin
      .from('businesses').select('*').eq('id', businessId).maybeSingle();
    const bizPatch: Record<string, unknown> = {};
    for (const [k, col] of Object.entries(BUSINESS_FIELDS)) {
      const v = k === 'logo_url' ? toStoragePath(b[k]) : b[k];
      if (v == null || v === '') continue;
      if (businessCreated || !bizNow?.[col]) bizPatch[col] = v;
    }
    if (Object.keys(bizPatch).length) {
      const { error: bpErr } = await admin.from('businesses').update(bizPatch).eq('id', businessId);
      if (bpErr) console.error('createBusinessApplication: business detail update failed', bpErr.message);
    }

    // ---- 5. one open application per business (SG3) -----------------
    const { data: existing, error: exErr } = await admin
      .from('business_applications')
      .select(SELECT)
      .eq('business_id', businessId)
      .not('status', 'in', `(${OPEN_APP.join(',')})`)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (exErr) {
      console.error('createBusinessApplication: open-app lookup failed', exErr.message);
      return json({ error: 'Could not start the application' }, 500);
    }
    if (existing) return json({ application: existing });

    // ---- 6. create the application ---------------------------------
    const status = typeof b.status === 'string' && APP_STATUS.has(b.status) ? b.status : 'draft';
    const row: Record<string, unknown> = {
      business_id: businessId,
      status,
      liquor_license: b.liquor_license === true,
    };
    const suppliedId = typeof b.id === 'string' && UUID_RE.test(b.id) ? b.id.toLowerCase() : null;
    if (suppliedId) row.id = suppliedId;

    const { data: created, error: cErr } = await admin
      .from('business_applications').insert(row).select(SELECT).single();
    if (cErr || !created) {
      console.error('createBusinessApplication: application insert failed', cErr?.message);
      if (businessCreated) {
        // roll back the just-bootstrapped identity so a retry is clean
        await admin.from('business_members').delete().eq('business_id', businessId).eq('user_id', caller.id);
        await admin.from('businesses').delete().eq('id', businessId);
      }
      return json({ error: 'Could not start the application' }, 500);
    }

    return json({ application: created });
  } catch (e) {
    console.error('createBusinessApplication: unhandled', e instanceof Error ? e.message : e);
    return json({ error: 'Internal error' }, 500);
  }
});
