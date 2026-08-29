/**
 * Shared plumbing for the service layer. Not a domain; components never import
 * this. Only the per-domain `base44.ts` / `supabase.ts` files use it.
 */

/**
 * List/query parameters, provider-neutral.
 *
 * `sort` is currently a Base44 order token (e.g. `'-created_date'`,
 * `'-start_time'`, `'sort_order'`) — passed straight through. When a domain
 * moves to Supabase its `supabase.ts` translates this into an
 * `.order(column, { ascending })`. Normalising `sort` into a structured
 * `{ field, dir }` is deferred to that per-domain cutover (see §11 / Step 3
 * decision: "seam now, normalize per-cutover").
 */
export interface ListParams {
  /** Equality filter map, e.g. `{ venue_id, status: 'active' }`. */
  where?: Record<string, unknown>;
  /** Base44 order token, e.g. `'-created_date'`. */
  sort?: string;
  /** Max rows. */
  limit?: number;
}

/** Thrown by every `supabase.ts` placeholder until that domain's cutover. */
export class NotImplementedError extends Error {
  constructor(domain: string, fn: string) {
    super(
      `services/${domain}: ${fn}() has no Supabase implementation yet. ` +
        `This domain is still on Base44 (VITE_BACKEND_${domain} is unset). ` +
        `The Supabase cutover lands in a later Phase 1 step.`,
    );
    this.name = 'NotImplementedError';
  }
}

/** Build a placeholder module method that always throws. */
export function notImplemented(domain: string, fn: string): never {
  throw new NotImplementedError(domain, fn);
}

/**
 * A stand-in for a domain's not-yet-written Supabase module: every property is a
 * function that throws {@link NotImplementedError}. Typed as the Base44 impl so
 * `resolve()` type-checks and `index.ts` can destructure it. Never reached at
 * runtime while the domain's `VITE_BACKEND_*` flag is unset.
 */
export function supabasePlaceholder<T extends object>(domain: string): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      if (prop === 'then' || typeof prop === 'symbol') return undefined;
      return () => notImplemented(domain, String(prop));
    },
  });
}
