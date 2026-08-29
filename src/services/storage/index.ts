import { resolve } from '../_backend';
import * as base44 from './base44';
import supabase from './supabase';

export type { PublicUploadResult, PrivateUploadResult } from './types';

export const { uploadFile, uploadPrivateFile } = resolve('storage', { base44, supabase });
