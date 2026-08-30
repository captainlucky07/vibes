// Shared HTTP helpers for the VIBES Edge Functions (Phase 1 Step 6b).
//
// Deno runtime. Nothing here is imported by the browser bundle.

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

/** JSON response with CORS headers. Never include internal error detail here. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

/** Standard preflight response. */
export function preflight(): Response {
  return new Response('ok', { headers: CORS_HEADERS });
}
