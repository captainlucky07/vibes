import { resolve } from '../_backend';
import * as base44 from './base44';
import * as supabase from './supabase';

export type {
  CurrentUser, RegisterInput, VerifyOtpInput, ResetPasswordInput,
  AuthChangeEvent, AuthChangeHandler, SessionInfo, Unsubscribe,
} from './types';

export const {
  getCurrentUser, signOut, redirectToLogin, register, verifyOtp, setToken,
  resendOtp, loginWithProvider, loginWithEmailPassword, resetPassword,
  requestPasswordReset, fetchAppPublicSettings, onAuthStateChange, getSession,
  establishRecoverySession,
} = resolve('auth', { base44, supabase });
