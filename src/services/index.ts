/**
 * The data-access layer (Independence Blueprint §11).
 *
 *   React components → React Query / hooks → services/* → Base44 (today)
 *
 * Components import ONLY from here and never touch `@/api/base44Client`, a
 * Supabase client, or any backend SDK. Each domain is a namespace:
 *
 *   import { venues, events } from '@/services';
 *   const list = await venues.listVenues({ sort: '-vibe_score', limit: 60 });
 *
 * Every domain currently resolves to its Base44 implementation. A domain moves
 * to Supabase one flag at a time (`VITE_BACKEND_<domain>=supabase`) with no
 * component change — see `_backend.ts`.
 */
export * as auth from './auth';
export * as profiles from './profiles';
export * as venues from './venues';
export * as events from './events';
export * as tonight from './tonight';
export * as artists from './artists';
export * as posts from './posts';
export * as comments from './comments';
export * as follows from './follows';
export * as reviews from './reviews';
export * as checkins from './checkins';
export * as rewards from './rewards';
export * as businesses from './businesses';
export * as subscriptions from './subscriptions';
export * as promotions from './promotions';
export * as bookings from './bookings';
export * as storage from './storage';
export * as verification from './verification';

export { activeBackends } from './_backend';
export type { Provider, Domain } from './_backend';
