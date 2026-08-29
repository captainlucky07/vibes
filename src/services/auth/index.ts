import { resolve } from '../_backend';
import * as base44 from './base44';
import supabase from './supabase';

export type {
  CurrentUser, RegisterInput, VerifyOtpInput, ResetPasswordInput,
} from './types';

export const {
  getCurrentUser, signOut, redirectToLogin, register, verifyOtp, setToken,
  resendOtp, loginWithProvider, loginWithEmailPassword, resetPassword,
  requestPasswordReset, fetchAppPublicSettings,
} = resolve('auth', { base44, supabase });
