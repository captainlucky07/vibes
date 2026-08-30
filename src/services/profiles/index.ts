import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type { Profile, UserStatus } from './types';

export const {
  updateMyProfile, adminSetUserStatus, deactivateMyAccount, listUsers,
} = resolve('profiles', { base44, supabase });
