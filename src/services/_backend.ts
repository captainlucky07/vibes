/**
 * Provider-selection seam for the data-access layer (Independence Blueprint §11).
 *
 * Every domain under `src/services/*` has two implementations — `base44.ts`
 * (current, live) and `supabase.ts` (placeholder until its cutover phase). This
 * module decides, per domain, which one `index.ts` re-exports.
 *
 * Selection is a build-time env flag: `VITE_BACKEND_<domain>=supabase` switches
 * that one domain. Unset (the default, and the only supported value today) →
 * Base44. There is no runtime switching and no global switch: the migration is
 * per-domain, one flag at a time, with no component change.
 *
 * NOTHING here talks to a backend. Components never import this file.
 */

export type Provider = 'base44' | 'supabase';

export type Domain =
  | 'auth'
  | 'profiles'
  | 'venues'
  | 'events'
  | 'tonight'
  | 'artists'
  | 'posts'
  | 'comments'
  | 'follows'
  | 'reviews'
  | 'checkins'
  | 'rewards'
  | 'businesses'
  | 'subscriptions'
  | 'promotions'
  | 'bookings'
  | 'storage'
  | 'verification';

const DEFAULT_PROVIDER: Provider = 'base44';

/** Vite injects `import.meta.env`; under vitest it exists too. Be defensive. */
function env(): Record<string, string | undefined> {
  try {
    return ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) ?? {};
  } catch {
    return {};
  }
}

/**
 * Which provider backs `domain` right now. Reads `VITE_BACKEND_<domain>`;
 * anything other than the literal `"supabase"` (including unset) means Base44.
 */
export function backendFor(domain: Domain): Provider {
  const flag = env()[`VITE_BACKEND_${domain}`];
  return flag === 'supabase' ? 'supabase' : DEFAULT_PROVIDER;
}

/**
 * Pick a domain's implementation module. `base44` and `supabase` must expose the
 * same shape — TypeScript enforces it at every call site — so `index.ts` can
 * re-export whichever one this returns without the rest of the app noticing.
 */
export function resolve<T>(domain: Domain, impls: { base44: T; supabase: T }): T {
  return impls[backendFor(domain)];
}

/** Diagnostics only — e.g. a dev banner or the Step 3 verification report. */
export function activeBackends(): Record<Domain, Provider> {
  const domains: Domain[] = [
    'auth', 'profiles', 'venues', 'events', 'tonight', 'artists', 'posts',
    'comments', 'follows', 'reviews', 'checkins', 'rewards', 'businesses',
    'subscriptions', 'promotions', 'bookings', 'storage', 'verification',
  ];
  return Object.fromEntries(domains.map((d) => [d, backendFor(d)])) as Record<Domain, Provider>;
}
