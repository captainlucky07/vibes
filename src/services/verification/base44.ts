import { table, invokeFn } from '../_base44';
import type { ListParams } from '../_shared';
import type { VerificationDocument, ViewDocResult } from './types';

const Docs = table<VerificationDocument>('VerificationDocument');

export const listVerificationDocuments = (params: ListParams = {}): Promise<VerificationDocument[]> =>
  Docs.list(params);
export const createVerificationDocument = (
  data: Partial<VerificationDocument>,
): Promise<VerificationDocument> => Docs.create(data);

/** Admin-only: exchange a document id for a short-lived signed URL
 *  (functions/viewVerificationDoc.js). Throws on error. */
export const viewVerificationDoc = (documentId: string): Promise<ViewDocResult> =>
  invokeFn('viewVerificationDoc', { document_id: documentId });
