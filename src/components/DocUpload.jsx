import { useState } from 'react';
import { uploadPrivateFile } from '@/services/storage';
import { createVerificationDocument } from '@/services/verification';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { UploadCloud, Loader2, FileText } from 'lucide-react';

export default function DocUpload({ applicantType, applicationId, documentType, documentLabel, onUploaded }) {
  const { user } = useCurrentUser();
  const [uploading, setUploading] = useState(false);
  const [done, setDone] = useState(null);

  const handle = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setUploading(true);
    try {
      const { file_uri } = await uploadPrivateFile(f);
      const doc = await createVerificationDocument({
        owner_id: user.id,
        applicant_type: applicantType,
        application_id: applicationId,
        document_type: documentType,
        document_label: documentLabel || documentType,
        file_uri,
        file_name: f.name,
        status: 'uploaded',
        uploaded_at: new Date().toISOString(),
      });
      setDone(doc);
      onUploaded?.(doc);
    } finally {
      setUploading(false);
    }
  };

  if (done) {
    return (
      <div className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-400/10 border border-emerald-400/30">
        <FileText className="w-4 h-4 text-emerald-400" />
        <span className="text-xs text-emerald-400 font-medium flex-1 truncate">{done.file_name}</span>
        <span className="text-[10px] text-emerald-400">Uploaded</span>
      </div>
    );
  }

  return (
    <label className="flex items-center gap-2 p-2.5 rounded-xl border-2 border-dashed border-border cursor-pointer hover:border-primary/40 transition-colors">
      {uploading ? <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /> : <UploadCloud className="w-4 h-4 text-muted-foreground" />}
      <span className="text-xs text-muted-foreground flex-1">{uploading ? 'Uploading…' : `Upload ${documentLabel || documentType}`}</span>
      <input type="file" className="hidden" onChange={handle} accept="image/*,application/pdf" />
    </label>
  );
}
