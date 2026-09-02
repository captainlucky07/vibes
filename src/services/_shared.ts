/**
 * Shared plumbing for the service layer. Not a domain; components never import
 * this. Only the per-domain `base44.ts` / `supabase.ts` files use it.
 */

/**
 * List/query parameters, provider-neutral.
 *
 * `sort` is currently a Base44 order token (e.g. `'-created_date'`,
 * `'-start_time'`, `'sort_order'`) — passed straight through. Each domain's
 * `supabase.ts` translates it into an `.order(column, { ascending })`.
 * Normalising `sort` into a structured `{ field, dir }` is deferred (see §11 /
 * Step 3 decision: "seam now, normalize per-cutover").
 */
export interface ListParams {
  /** Equality filter map, e.g. `{ venue_id, status: 'active' }`. */
  where?: Record<string, unknown>;
  /** Base44 order token, e.g. `'-created_date'`. */
  sort?: string;
  /** Max rows. */
  limit?: number;
}
