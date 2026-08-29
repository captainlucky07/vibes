import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (user.role !== 'admin') return Response.json({ error: 'Admin access required' }, { status: 403 });
    const body = await req.json().catch(() => ({}));
    const docId = body.document_id;
    if (!docId) return Response.json({ error: 'document_id required' }, { status: 400 });
    const doc = await base44.asServiceRole.entities.VerificationDocument.get(docId);
    if (!doc || !doc.file_uri) return Response.json({ error: 'Document not found' }, { status: 404 });
    const result = await base44.asServiceRole.integrations.Core.CreateFileSignedUrl({
      file_uri: doc.file_uri,
      expires_in: 300,
    });
    return Response.json({ signed_url: result.signed_url, document: doc });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}
