// Phase 1 Step 13 — admin-only signed-URL broker for a private verification
// document. Mirrors `functions/viewVerificationDoc.js` (Base44): same input
// (`{ document_id }`), same admin gate, same `{ signed_url, document }` response.
//
// Why a function: the `verification` Storage bucket is PRIVATE (migration 0018),
// `verification_documents` is never public (RLS 0017), and a non-admin must
// never obtain a URL to someone else's identity document. This function
// verifies the caller is a platform admin (from the verified token + user_roles)
// and, as the service role, mints a short-lived (300 s) signed URL. It never
// returns the service-role key and never streams the object bytes.
//
// Deno runtime. The service-role key never leaves this process.

import { json, preflight } from '../_shared/http.ts';
import { envReady, resolveCaller, serviceClient } from '../_shared/auth.ts';

const VERIFICATION_BUCKET = 'verification';
const SIGNED_URL_TTL_SECONDS = 300;

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return preflight();
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!envReady()) return json({ error: 'Server misconfigured' }, 500);

  try {
    // ---- 1. authenticate the caller (verified token only) ----------------
    const caller = await resolveCaller(req);
    if (!caller) return json({ error: 'Unauthorized' }, 401);

    const admin = serviceClient();

    // ---- 2. caller must be a platform admin (user_roles) -----------------
    const { data: adminRow, error: rErr } = await admin
      .from('user_roles')
      .select('role')
      .eq('user_id', caller.id)
      .eq('role', 'admin')
      .maybeSingle();
    if (rErr) {
      console.error('viewVerificationDoc: role lookup failed', rErr.message);
      return json({ error: 'Could not load document' }, 500);
    }
    if (!adminRow) return json({ error: 'Admin access required' }, 403);

    // ---- 3. parse + validate ------------------------------------------
    const body = await req.json().catch(() => null);
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid payload' }, 400);
    }
    const docId = typeof (body as Record<string, unknown>).document_id === 'string'
      ? ((body as Record<string, unknown>).document_id as string).trim()
      : '';
    if (!docId) return json({ error: 'document_id required' }, 400);

    // ---- 4. load the document (service role — RLS bypassed) -----------
    const { data: doc, error: dErr } = await admin
      .from('verification_documents')
      .select('*')
      .eq('id', docId)
      .maybeSingle();
    if (dErr) {
      console.error('viewVerificationDoc: document lookup failed', dErr.message);
      return json({ error: 'Could not load document' }, 500);
    }
    if (!doc || !doc.storage_path) return json({ error: 'Document not found' }, 404);

    // ---- 5. mint a short-lived signed URL ----------------------------
    const { data: signed, error: sErr } = await admin.storage
      .from(VERIFICATION_BUCKET)
      .createSignedUrl(String(doc.storage_path), SIGNED_URL_TTL_SECONDS);
    if (sErr || !signed?.signedUrl) {
      console.error('viewVerificationDoc: signing failed', sErr?.message);
      return json({ error: 'Could not load document' }, 404);
    }

    return json({ signed_url: signed.signedUrl, document: doc });
  } catch (e) {
    console.error('viewVerificationDoc: unhandled', e instanceof Error ? e.message : e);
    return json({ error: 'Internal error' }, 500);
  }
});
