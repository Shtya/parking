'use client';

import Link from 'next/link';
import { Suspense, use, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArchiveRestore, ArrowLeft, CalendarClock, CheckCircle2, Download, Eye, FileText, FileWarning, Lock, Map as MapIcon, Paperclip, Pencil, Trash2, XCircle } from 'lucide-react';
import { api, isApprovalPending } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, isoToday, tenantName } from '@/lib/format';
import type { Contract, Floor } from '@/lib/types';
import { Badge, Button, Card, CardHeader, ContractStatusBadge, ErrorState, Field, Input, LevelSign, Modal, PageHeader, Skeleton, Table, Td, Textarea, Th, cn, DateInput } from '@/components/ui';
import { usePerm, useI18n } from '@/components/providers';
import { ArchiveDialog, PdfReportDialog } from '@/components/record-dialogs';
import { ContractEditModal } from '@/components/contract-edit';
import { EjarUpload, needsEjar, type UploadedFile } from '@/components/ejar-upload';

function ContractDetail({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const { perm } = usePerm();
  const qc = useQueryClient();
  const router = useRouter();
  const sp = useSearchParams();
  const { data: c, isLoading, error, refetch } = useQuery({ queryKey: ['contract', id], queryFn: () => api<Contract>(`/contracts/${id}`) });
  const floors = useQuery({ queryKey: ['floors'], queryFn: () => api<Floor[]>('/floors') });
  const [renewOpen, setRenewOpen] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [renewEjar, setRenewEjar] = useState<UploadedFile | null>(null);
  const [attachEjar, setAttachEjar] = useState<UploadedFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [renew, setRenew] = useState({ startDate: '', increase: 0, notes: '', ejarNumber: '' });
  const [term, setTerm] = useState({ date: isoToday(), reason: '' });

  useEffect(() => {
    if (sp.get('renew') === '1' && c && (c.status === 'ACTIVE' || c.status === 'EXPIRED') && !c.renewedBy) setRenewOpen(true);
  }, [sp, c]);

  if (error) return <ErrorState error={error} onRetry={refetch} />;
  if (isLoading || !c) return <Skeleton className="h-96" />;

  const invalidate = () => {
    ['contract', 'contracts', 'dashboard', 'floor', 'floors'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  };

  const renewNeedsEjar = needsEjar([...(c.spots ?? []).map((s) => s.kind), ...(c.allocations ?? []).map((a) => a.kind)]);
  const doRenew = async () => {
    if (renewNeedsEjar && !renew.ejarNumber.trim()) return toast.error(t.ejar.numberRequired);
    if (renewNeedsEjar && !renewEjar) return toast.error(t.ejar.required);
    setBusy(true);
    try {
      const n = await api<Contract>(`/contracts/${id}/renew`, {
        method: 'POST',
        body: { startDate: renew.startDate || undefined, priceIncreasePercent: renew.increase || undefined, notes: renew.notes || undefined, ejarAttachmentId: renewEjar?.id, ejarNumber: renew.ejarNumber.trim() || undefined },
      });
      toast.success(`${t.contracts.renew}: ${n.number}`);
      invalidate();
      setRenewOpen(false);
      router.push(`/contracts/${n.id}`);
    } catch (e) {
      if (isApprovalPending(e)) setRenewOpen(false);
      else toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const doTerminate = async () => {
    setBusy(true);
    try {
      await api(`/contracts/${id}/terminate`, { method: 'POST', body: term });
      toast.success(t.common.saved);
      invalidate();
      setTermOpen(false);
    } catch (e) {
      if (isApprovalPending(e)) setTermOpen(false);
      else toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const linkEjar = async (f: UploadedFile | null) => {
    setAttachEjar(f);
    if (!f) return;
    try {
      await api(`/contracts/${id}`, { method: 'PATCH', body: { ejarAttachmentId: f.id } });
      toast.success(t.ejar.uploaded);
      setAttachEjar(null);
      invalidate();
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    }
  };
  const restore = async () => {
    try {
      await api(`/contracts/${id}/restore`, { method: 'POST', body: {} });
      toast.success(t.archive.restored);
      invalidate();
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    }
  };
  const markReviewed = async () => {
    await api(`/contracts/${id}`, { method: 'PATCH', body: { needsReview: false } });
    toast.success(t.common.saved);
    invalidate();
  };

  const byFloor = new Map<string, NonNullable<Contract['spots']>>();
  c.spots?.forEach((s) => byFloor.set(s.spot.floor.code, [...(byFloor.get(s.spot.floor.code) ?? []), s]));
  const total = (c.spots?.length ?? 0) + (c.allocations?.reduce((a, x) => a + x.quantity, 0) ?? 0);
  const daily = c.billing === 'DAILY';
  // daily (2F) bookings are not renewed — a new booking is made instead
  const canRenew = !daily && (c.status === 'ACTIVE' || c.status === 'EXPIRED') && !c.renewedBy;
  const bookedDays = Math.round((Date.parse(c.endDate) - Date.parse(c.startDate)) / 86_400_000) + 1;
  const vatAmount = c.vatAmount == null || c.annualAmount == null ? null : Number(c.vatAmount);
  const archived = Boolean(c.archivedAt);
  const running = c.status === 'ACTIVE' || c.status === 'DRAFT';
  const canTerminate = !archived && running && perm('contracts.terminate');
  const canEdit = !archived && running && perm('contracts.update');
  const ejarFile = c.attachments?.find((a) => a.kind === 'EJAR');
  const canView = perm('attachments.view');
  const canDownload = perm('attachments.download');

  return (
    <>
      <PageHeader
        back={
          <Link href="/contracts" className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
            <ArrowLeft className="size-3.5 rtl:rotate-180" />
            {t.contracts.title}
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {c.number}
            <ContractStatusBadge status={c.status} daysLeft={c.daysLeft} />
            {daily && <Badge tone="amber">{t.daily.short}</Badge>}
            {c.needsReview && <Badge tone="amber">{t.contracts.needsReview}</Badge>}
            {archived && <Badge tone="red">{t.report.archived}</Badge>}
          </span>
        }
        subtitle={
          <Link href={`/tenants/${c.tenant.id}`} className="hover:text-primary">
            {tenantName(c.tenant, locale)}
          </Link>
        }
        actions={
          archived ? (
            perm('contracts.delete') && (
              <Button variant="outline" onClick={restore}>
                <ArchiveRestore className="size-4" />
                {t.archive.restore}
              </Button>
            )
          ) : (
          <>
            {perm('contracts.delete') && (
              <Button variant="ghost" className="text-danger" onClick={() => setArchiveOpen(true)}>
                <Trash2 className="size-4" />
                {t.archive.deleteContract}
              </Button>
            )}
            <Button variant="outline" onClick={() => setPdfOpen(true)}>
              <FileText className="size-4" />
              {t.report.pdf}
            </Button>
            {canEdit && (
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <Pencil className="size-4" />
                {t.common.edit}
              </Button>
            )}
            {c.needsReview && (
              <Button variant="outline" onClick={markReviewed}>
                <CheckCircle2 className="size-4" />
                {t.contracts.markReviewed}
              </Button>
            )}
            {canTerminate && (
              <Button variant="outline" className="text-danger" onClick={() => setTermOpen(true)}>
                <XCircle className="size-4" />
                {t.contracts.terminate}
              </Button>
            )}
          </>
          )
        }
      />

      {/* the focal point: time left on the contract */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-[1.3fr_1fr]">
        <div
          className={cn(
            'rounded-sheet p-5 shadow-e1',
            c.status !== 'ACTIVE' ? 'bg-surface' : c.daysLeft <= 30 ? 'bg-danger-soft' : c.daysLeft <= 60 ? 'bg-warning-soft' : 'bg-surface',
          )}
        >
          <p className="text-[14px] font-bold text-muted">{c.status === 'ACTIVE' ? (c.daysLeft >= 0 ? t.contracts.daysRemaining : t.contracts.daysOverdue) : t.contractStatus[c.status]}</p>
          {c.status === 'ACTIVE' ? (
            <p className={cn('stencil mt-2 text-stencil', c.daysLeft <= 30 ? 'text-danger' : c.daysLeft <= 60 ? 'text-warning' : 'text-fg')}>{fmtNumber(Math.abs(c.daysLeft), locale)}</p>
          ) : (
            <p className="stencil mt-2 text-[26px] text-muted">{fmtDate(c.terminatedAt ?? c.endDate, locale)}</p>
          )}
          {c.ejarNumber && (
            <p className="mt-3 text-[13px] text-muted">
              {t.ejar.number}: <b className="font-sign text-[14px] text-fg" dir="ltr">{c.ejarNumber}</b>
            </p>
          )}
          <p className="mt-3 text-[14px]">
            <span className="font-semibold">{fmtDate(c.startDate, locale)}</span> <span className="text-muted">–</span>{' '}
            <span className="font-semibold">{fmtDate(c.endDate, locale)}</span>
            {daily && (
              <span className="text-muted">
                {' '}
                · {fmtNumber(bookedDays, locale)} {bookedDays === 1 ? t.common.day : t.common.days}
              </span>
            )}
          </p>
          {c.terminatedAt && (
            <p className="mt-2 text-sm font-semibold text-danger">
              {t.contracts.terminatedOn} {fmtDate(c.terminatedAt, locale)}: {c.terminationReason}
            </p>
          )}
          {(c.renewedFrom || c.renewedBy) && (
            <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              {c.renewedFrom && (
                <span>
                  {t.contracts.renewedFrom}{' '}
                  <Link className="font-sign font-bold text-accent hover:underline" href={`/contracts/${c.renewedFrom.id}`}>
                    {c.renewedFrom.number}
                  </Link>
                </span>
              )}
              {c.renewedBy && (
                <span>
                  {t.contracts.renewedBy}{' '}
                  <Link className="font-sign font-bold text-accent hover:underline" href={`/contracts/${c.renewedBy.id}`}>
                    {c.renewedBy.number}
                  </Link>
                </span>
              )}
            </p>
          )}
          {canRenew && !archived && perm('contracts.renew') && (
            <Button variant={c.daysLeft <= 60 ? 'highlight' : 'primary'} className="mt-4" onClick={() => setRenewOpen(true)}>
              <CalendarClock className="size-4" />
              {t.contracts.renew}
            </Button>
          )}
        </div>
        <dl className="grid content-start gap-px overflow-hidden rounded-sheet bg-border/70 shadow-e1">
          <div className="bg-surface p-5">
            <dt className="text-[13px] font-semibold text-muted">{daily ? t.vat.value : t.contracts.annual}</dt>
            <dd className="font-sign mt-1 text-[24px] leading-tight font-bold">{fmtMoney(c.annualAmount, locale)}</dd>
            {!daily && c.annualAmount != null && (
              <dd className="text-[13px] text-muted">
                {fmtMoney(Number(c.annualAmount) / 12, locale)} {t.dashboard.monthly}
              </dd>
            )}
            {vatAmount != null && (
              <dd className="mt-2 grid gap-0.5 border-t border-border/70 pt-2 text-[13px]">
                <span className="flex justify-between gap-3">
                  <span className="text-muted">{t.vat.vat.replace('{p}', String(Number(c.annualAmount) ? Math.round((vatAmount / Number(c.annualAmount)) * 1000) / 10 : 15))}</span>
                  <b className="font-sign">{fmtMoney(vatAmount, locale)}</b>
                </span>
                <span className="flex justify-between gap-3">
                  <span className="font-semibold">{t.vat.total}</span>
                  <b className="font-sign">{fmtMoney(Number(c.annualAmount) + vatAmount, locale)}</b>
                </span>
              </dd>
            )}
          </div>
          <div className="bg-surface p-5">
            <dt className="text-[13px] font-semibold text-muted">{t.contracts.totalSpots}</dt>
            <dd className="font-sign mt-1 text-[24px] leading-tight font-bold">{fmtNumber(total, locale)}</dd>
            <dd className="mt-2 flex flex-wrap gap-1">
              {[...new Set([...byFloor.keys(), ...(c.allocations?.map((a) => a.floor.code) ?? [])])].map((f) => (
                <LevelSign key={f} code={f} size="sm" />
              ))}
            </dd>
          </div>
        </dl>
      </section>

      <section className="mt-6">
        <h2 className="mb-3 text-[15px] font-extrabold">{t.contracts.spots}</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[...byFloor.entries()].map(([floor, lines]) => (
            <div key={floor} data-level={floor} className="overflow-hidden rounded-panel bg-surface shadow-e1">
              <div className="flex items-center justify-between gap-2 border-s-4 border-[var(--lv)] px-4 py-3">
                <p className="flex items-center gap-2 font-bold">
                  <LevelSign code={floor} size="sm" />
                  {locale === 'ar' ? lines[0].spot.floor.nameAr : lines[0].spot.floor.nameEn}
                </p>
                <Link href={`/floors/${floor}`} className="flex items-center gap-1 text-[13px] font-bold text-accent hover:underline">
                  <MapIcon className="size-3.5" aria-hidden />
                  {t.contracts.onPlan}
                </Link>
              </div>
              <div className="flex flex-wrap gap-1.5 px-4 pb-4">
                {lines.map((l) => (
                  <span
                    key={l.id}
                    title={`${t.kind[l.kind]}${l.kind === 'PAID' ? `, ${fmtMoney(l.annualPrice, locale)}` : ''}`}
                    className={cn(
                      'font-sign grid h-9 min-w-9 place-items-center rounded-t-[7px] rounded-b-[3px] px-1.5 text-[14px] font-bold',
                      l.kind === 'INCLUDED' && 'bg-[var(--st-rented)] text-white',
                      l.kind === 'PAID' && 'bg-[var(--st-paid)] text-white',
                      l.kind === 'FREE' && 'bg-surface text-[var(--st-free)] ring-1 ring-[var(--st-free)] ring-inset [background-image:repeating-linear-gradient(90deg,transparent_0_4px,color-mix(in_oklab,var(--st-free)_22%,transparent)_4px_6px)]',
                    )}
                  >
                    {l.spot.label}
                  </span>
                ))}
              </div>
            </div>
          ))}
          {c.allocations?.map((a) => (
            <div key={a.id} data-level={a.floor.code} className="flex items-center gap-4 overflow-hidden rounded-panel border-s-4 border-[var(--lv)] bg-surface px-4 py-4 shadow-e1">
              <LevelSign code={a.floor.code} size="sm" />
              <p className="flex-1 font-bold">{locale === 'ar' ? a.floor.nameAr : a.floor.nameEn}</p>
              <p className="text-end text-sm">
                <span className="font-sign text-[1.5rem] font-bold">×{a.quantity}</span>
                <span className="block text-[12px] text-muted">
                  {t.kind[a.kind]}
                  {a.kind === 'PAID' && <>, {fmtMoney(a.annualPrice, locale)}</>}
                </span>
              </p>
            </div>
          ))}
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
          <span className="flex items-center gap-1.5">
            <span className="size-3 rounded-[2px] bg-[var(--st-paid)]" />
            {t.kind.PAID}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-3 rounded-[2px] ring-1 ring-[var(--st-free)] ring-inset [background-image:repeating-linear-gradient(90deg,transparent_0_2px,color-mix(in_oklab,var(--st-free)_40%,transparent)_2px_3px)]" />
            {t.kind.FREE}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-3 rounded-[2px] bg-[var(--st-rented)]" />
            {t.kind.INCLUDED}
          </span>
        </p>
      </section>

      {/* attachments — Ejar contract copy */}
      <Card className="mt-6">
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <Paperclip className="size-4 text-muted" aria-hidden />
              {t.ejar.attachments}
            </span>
          }
        />
        <div className="px-5 pb-5">
          {!c.attachments?.length ? (
            <div className="flex flex-wrap items-start gap-3">
              <p className="flex items-center gap-2 text-[13px] font-semibold text-warning">
                <FileWarning className="size-4" aria-hidden />
                {t.ejar.missing}
              </p>
              {canEdit && <EjarUpload className="w-full" value={attachEjar} onChange={linkEjar} />}
            </div>
          ) : (
            <ul className="divide-y divide-border/70">
              {c.attachments.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <FileText className={cn('size-5 shrink-0', a.kind === 'EJAR' ? 'text-accent' : 'text-muted')} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-bold" dir="ltr" title={a.fileName}>
                      {a.fileName}
                    </p>
                    <p className="text-[12px] text-muted">
                      {a.kind === 'EJAR' ? t.ejar.title : t.ejar.older} · {fmtNumber(a.size / 1024, locale)} KB · {fmtDateTime(a.createdAt, locale)}
                      {a.uploadedBy ? ` · ${a.uploadedBy.name}` : ''}
                    </p>
                  </div>
                  {canView || canDownload ? (
                    <div className="flex gap-1.5">
                      {canView && (
                        <a href={`/api/attachments/${a.id}`} target="_blank" rel="noopener">
                          <Button size="sm" variant="outline">
                            <Eye className="size-3.5" aria-hidden />
                            {t.ejar.open}
                          </Button>
                        </a>
                      )}
                      {canDownload && (
                        <a href={`/api/attachments/${a.id}?download=1`}>
                          <Button size="sm" variant="ghost">
                            <Download className="size-3.5" aria-hidden />
                            {t.ejar.download}
                          </Button>
                        </a>
                      )}
                    </div>
                  ) : (
                    <span className="flex items-center gap-1.5 text-[12px] text-muted">
                      <Lock className="size-3.5" aria-hidden />
                      {t.ejar.locked}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!!c.attachments?.length && !ejarFile && canEdit && <EjarUpload className="mt-3" value={attachEjar} onChange={linkEjar} />}
        </div>
      </Card>

      {archived && (
        <p className="mt-6 rounded-panel bg-danger-soft px-4 py-3 text-[13px] text-danger">
          {t.archive.archivedOn}: {fmtDate(c.archivedAt!, locale)}
          {c.archiveReason ? ` — ${c.archiveReason}` : ''}
        </p>
      )}

      {c.notes && (
        <Card className="mt-6 p-5">
          <p className="text-[13px] font-bold text-muted">{t.common.notes}</p>
          <p className="mt-1 text-sm whitespace-pre-wrap">{c.notes}</p>
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader title={t.contracts.deliveries} />
        {!c.deliveries?.length ? (
          <p className="px-5 pb-5 text-sm text-muted">—</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t.common.date}</Th>
                <Th>{t.notifications.channel}</Th>
                <Th>{t.notifications.recipient}</Th>
                <Th>{t.common.status}</Th>
                <Th>{t.settings.daysBefore}</Th>
              </tr>
            </thead>
            <tbody>
              {c.deliveries.map((d) => (
                <tr key={d.id}>
                  <Td className="whitespace-nowrap text-xs">{fmtDateTime(d.createdAt, locale)}</Td>
                  <Td>
                    <Badge>{d.channel}</Badge>
                  </Td>
                  <Td className="text-xs" dir="ltr">
                    {d.recipientType} · {d.channel === 'IN_APP' ? 'in-app' : d.recipient}
                  </Td>
                  <Td>
                    <Badge tone={d.status === 'SENT' ? 'green' : d.status === 'FAILED' ? 'red' : 'gray'}>{d.status}</Badge>
                    {d.error && <p className="text-[11px] text-muted">{d.error}</p>}
                  </Td>
                  <Td>{d.daysBefore ?? '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Modal
        open={renewOpen}
        onClose={() => setRenewOpen(false)}
        title={t.contracts.renewTitle}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenewOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button loading={busy} onClick={doRenew}>
              {t.contracts.renew}
            </Button>
          </>
        }
      >
        <p className="mb-4 text-sm text-muted">{t.contracts.renewHint}</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t.contracts.start} hint={t.common.optional}>
            <DateInput value={renew.startDate} onChange={(e) => setRenew({ ...renew, startDate: e.target.value })} />
          </Field>
          <Field label={t.contracts.increase}>
            <Input type="number" step="0.5" value={renew.increase} onChange={(e) => setRenew({ ...renew, increase: Number(e.target.value) })} />
          </Field>
          <Field label={t.common.notes} className="sm:col-span-2">
            <Textarea value={renew.notes} onChange={(e) => setRenew({ ...renew, notes: e.target.value })} />
          </Field>
          {renewNeedsEjar && (
            <Field label={`${t.ejar.number} *`} className="sm:col-span-2">
              <Input dir="ltr" inputMode="numeric" maxLength={40} placeholder={t.ejar.numberPh} value={renew.ejarNumber} onChange={(e) => setRenew({ ...renew, ejarNumber: e.target.value })} />
            </Field>
          )}
          {renewNeedsEjar && <EjarUpload className="sm:col-span-2" required value={renewEjar} onChange={setRenewEjar} />}
        </div>
      </Modal>

      {canEdit && floors.data && <ContractEditModal open={editOpen} onClose={() => setEditOpen(false)} contract={c} floors={floors.data} />}
      <ArchiveDialog open={archiveOpen} onClose={() => setArchiveOpen(false)} kind="contracts" ids={[c.id]} label={`${c.number} — ${tenantName(c.tenant, locale)}`} onDone={() => router.push('/contracts')} />
      <PdfReportDialog open={pdfOpen} onClose={() => setPdfOpen(false)} path={`/print/contract/${c.id}`} title={t.report.pdfTitle} />

      <Modal
        open={termOpen}
        onClose={() => setTermOpen(false)}
        title={t.contracts.terminateTitle}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTermOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="danger" loading={busy} disabled={term.reason.trim().length < 2} onClick={doTerminate}>
              {t.contracts.terminate}
            </Button>
          </>
        }
      >
        <p className="mb-4 text-sm text-muted">{t.contracts.terminateHint}</p>
        <div className="grid gap-4">
          <Field label={t.common.date}>
            <DateInput value={term.date} onChange={(e) => setTerm({ ...term, date: e.target.value })} />
          </Field>
          <Field label={`${t.common.reason} *`}>
            <Textarea value={term.reason} onChange={(e) => setTerm({ ...term, reason: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </>
  );
}

export default function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <ContractDetail id={id} />
    </Suspense>
  );
}
