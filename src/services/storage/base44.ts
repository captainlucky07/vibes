import { base44 } from '../_base44';
import type { PublicUploadResult, PrivateUploadResult } from './types';

/** Upload a public asset (venue/event/post/avatar image). Returns `{ file_url }`. */
export async function uploadFile(file: File): Promise<PublicUploadResult> {
  return (await base44.integrations.Core.UploadFile({ file })) as PublicUploadResult;
}

/** Upload a private document (verification docs). Returns `{ file_uri }`. */
export async function uploadPrivateFile(file: File): Promise<PrivateUploadResult> {
  return (await base44.integrations.Core.UploadPrivateFile({ file })) as PrivateUploadResult;
}
