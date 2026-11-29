'use client';

import { useRef, useState } from 'react';
import { FileCheck2, FileUp, Loader2, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { fmtNumber } from '@/lib/format';
import { Button, cn } from './ui';
import { useI18n } from './providers';

export interface UploadedFile {
  id: string;
  fileName: string;
  size: number;
}

const MAX = 4 * 1024 * 1024;

/**
 * Ejar contract copy (PDF). Uploads immediately and hands back the attachment id,
 * which is sent as "ejarAttachmentId" with the contract (also works when the contract is held for approval).
 */
export function EjarUpload({
  value, onChange, required, error, className,
}: {
  value: UploadedFile | null;
  onChange: (f: UploadedFile | null) => void;
  required?: boolean;
  error?: string | null;
  className?: string;
}) {
  const { t, locale } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setErr(null);
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) return setErr(t.ejar.notPdf);
    if (file.size > MAX) return setErr(t.ejar.tooLarge);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const a = await api<UploadedFile>('/attachments', { method: 'POST', body: fd });
      onChange(a);
    } catch (e) {
      setErr(e instanceof ApiError ? (e.code === 'NOT_PDF' ? t.ejar.notPdf : e.code === 'UPLOAD_TOO_LARGE' ? t.ejar.tooLarge : e.message) : String(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const shown = err ?? error;
  return (
    <div className={cn('rounded-input border border-dashed p-3', shown ? 'border-danger bg-danger-soft/40' : value ? 'border-success/60 bg-success-soft/40' : 'border-border-strong', className)}>
      <p className="text-[13px] font-bold">
        {t.ejar.required}
        {required && <span className="text-danger"> *</span>}
      </p>
      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{t.ejar.hint}</p>
      <input ref={input} type="file" accept="application/pdf,.pdf" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} aria-label={t.ejar.upload} />
      {value ? (
        <div className="mt-2 flex items-center gap-2">
          <FileCheck2 className="size-4 shrink-0 text-success" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold" dir="ltr" title={value.fileName}>
            {value.fileName}
          </span>
          <span className="font-sign shrink-0 text-[11px] text-muted">{fmtNumber(value.size / 1024, locale)} KB</span>
          <Button size="sm" variant="ghost" onClick={() => input.current?.click()} disabled={busy}>
            {t.ejar.replace}
          </Button>
          <Button size="icon" variant="ghost" onClick={() => onChange(null)} aria-label={t.common.delete}>
            <X className="size-4" />
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" className="mt-2" onClick={() => input.current?.click()} disabled={busy}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <FileUp className="size-3.5" aria-hidden />}
          {busy ? t.ejar.uploading : t.ejar.upload}
        </Button>
      )}
      {shown && <p className="mt-2 text-[12px] font-semibold text-danger">{shown}</p>}
    </div>
  );
}

/** Kinds that need the Ejar copy: included with the office, or a paid extra. */
export const needsEjar = (kinds: string[]) => kinds.some((k) => k === 'INCLUDED' || k === 'PAID');
