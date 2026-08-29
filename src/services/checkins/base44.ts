import { table, invokeFn } from '../_base44';
import type { ListParams } from '../_shared';
import type { CheckIn, CheckInResult } from './types';

const CheckIns = table<CheckIn>('CheckIn');

export const listCheckIns = (params: ListParams = {}): Promise<CheckIn[]> => CheckIns.list(params);

/**
 * Request a check-in. The server validates and awards coins
 * (functions/awardCheckInCoins.js). Throws on error; returns
 * `{ check_in, coins_awarded }`.
 */
export const checkIn = (args: { venueId: string; eventId?: string }): Promise<CheckInResult> =>
  invokeFn('awardCheckInCoins', {
    venue_id: args.venueId,
    event_id: args.eventId || undefined,
  });
