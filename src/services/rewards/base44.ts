import { table } from '../_base44';
import type { ListParams } from '../_shared';
import type { RewardTransaction } from './types';

const Ledger = table<RewardTransaction>('RewardTransaction');

/** The caller's (or, for admins, anyone's) coin-ledger rows. Read only. */
export const listRewardTransactions = (params: ListParams = {}): Promise<RewardTransaction[]> =>
  Ledger.list(params);
