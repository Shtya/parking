'use client';

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Archive, FileText } from 'lucide-react';
import { api, ApiError, isApprovalPending } from '@/lib/api';
import type { Locale } from '@/lib/i18n';
import { Button, Checkbox, Field, Input, Modal, Select } from './ui';
import { useI18n, usePerm } from './providers';

/**
 * Delete = archive. Records leave the active list; everything stays in the archive
 * for records, future need or review (client rule, feedback 26/11).
 */
export function ArchiveDialog({
  open, onClose, kind, ids, label, onDone,
}: {
  open: boolean;
  onClose: () => void;
  kind: 'tenants' | 'contracts';
  ids: string[];
  /** what is being deleted, e.g. the tenant name or "3 selected" */
  label: string;
  onDone?: () => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{ tenant: string; contracts: string[] }[]>([]);
  useEffect(() => {
    if (open) {
      setReason('');
      setErr(null);
      setBlocked([]);
    }
  }, [open]);

  const submit = async () => {
    if (reason.trim().length < 2) return setErr(t.designation.reasonRequired);
    setBusy(true);
    try {
      await api(`/${kind}/archive`, { method: 'POST', body: { ids, reason: reason.trim() } });
      toast.success(t.archive.done);
      ['tenants', 'contracts', 'tenant', 'contract', 'dashboard', 'floors', 'floor', 'report'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      onDone?.();
      onClose();
    } catch (e) {
      if (isApprovalPending(e)) {
        onDone?.();
        return onClose();
      }
      if (e instanceof ApiError && e.code === 'TENANT_HAS_ACTIVE_CONTRACTS') setBlocked((e.details as typeof blocked) ?? []);
      setErr(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const title = kind === 'tenants' ? (ids.length > 1 ? t.archive.deleteTenants : t.archive.deleteTenant) : ids.length > 1 ? t.archive.deleteContracts : t.archive.deleteContract;
  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={
        <span className="flex items-center gap-2">
          <Archive className="size-4 text-danger" aria-hidden />
          {title}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t.common.cancel}
          </Button>
          <Button variant="danger" onClick={submit} loading={busy}>
            {t.common.yesDelete}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="rounded-input bg-sunken/70 px-3 py-2.5">
          <p className="text-[14px] font-bold">{label}</p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">{kind === 'tenants' ? t.archive.tenantHint : t.archive.contractHint}</p>
        </div>
        <Field label={`${t.archive.reason} *`} error={err && !blocked.length ? err : null}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t.archive.reasonPh} maxLength={500} autoFocus />
        </Field>
        {!!blocked.length && (
          <div className="rounded-input bg-danger-soft px-3 py-2.5 text-[13px] text-danger">
            <p className="font-bold">{t.archive.blocked}</p>
            <ul className="mt-1 list-disc ps-5">
              {blocked.map((b) => (
                <li key={b.tenant}>
                  {b.tenant}: <span className="font-sign">{b.contracts.join(', ')}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** "PDF report" options: include financial data (only when allowed) + language. Opens the print-ready report. */
export function PdfReportDialog({ open, onClose, path, title }: { open: boolean; onClose: () => void; path: string; title: string }) {
  const { t, locale } = useI18n();
  const { perm } = usePerm();
  const canFinance = perm('finance.view');
  const [finance, setFinance] = useState(true);
  const [lang, setLang] = useState<Locale>(locale);
  useEffect(() => {
    if (open) {
      setFinance(canFinance);
      setLang(locale);
    }
  }, [open, canFinance, locale]);
  const go = () => {
    window.open(`${path}?lang=${lang}&finance=${finance && canFinance ? 1 : 0}`, '_blank', 'noopener');
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <FileText className="size-4 text-accent" aria-hidden />
          {title}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button onClick={go}>{t.report.generate}</Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div>
          <Checkbox label={t.money.includeFinance} checked={finance && canFinance} disabled={!canFinance} onChange={setFinance} />
          {!canFinance && <p className="mt-1.5 text-[12px] text-muted">{t.money.hiddenHint}</p>}
        </div>
        <Field label={t.report.language}>
          <Select value={lang} onChange={(e) => setLang(e.target.value as Locale)}>
            <option value="ar">العربية</option>
            <option value="en">English</option>
          </Select>
        </Field>
      </div>
    </Modal>
  );
}
