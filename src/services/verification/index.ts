import { resolve } from '../_backend';
import * as base44 from './base44';
import supabase from './supabase';

export type { VerificationDocument, ViewDocResult } from './types';

export const {
  listVerificationDocuments, createVerificationDocument, viewVerificationDoc,
} = resolve('verification', { base44, supabase });
