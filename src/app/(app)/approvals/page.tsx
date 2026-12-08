'use client';

import Link from 'next/link';
import { Suspense, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRight, Check, CircleDot, ClipboardCheck, ExternalLink, FileSearch, Undo2, X } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { fmtDateTime, fmtMoney, fmtNumber } from '@/lib/format';
import type { ApprovalDetails, ApprovalRequest, ApprovalStatus } from '@/lib/types';
import { Badge, Button, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Skeleton, cn } from '@/components/ui';
import { Pager } from '@/components/pager';
import { useI18n, useMe, useMounted } from '@/components/providers';

type Box = 'inbox' | 'mine' | 'all';
const TONE: Record<ApprovalStatus, 'amber' | 'green' | 'red' | 'gray'> = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red', CANCELLED: 'gray', FAILED: 'red' };
const PAGE = 20;

/** Where the approved action's result lives, when it is something you can open. */
function resultHref(r: ApprovalRequest & { result?: { id?: string } | null }) {
  const id = r.result?.id;
  if (r.permission.startsWith('contracts.')) return id ? `/contracts/${id}` : r.params.id ? `/contracts/${r.params.id}` : null;
  if (r.permission.startsWith('tenants.') && r.permission !== 'tenants.delete') return id && r.permission === 'tenants.create' ? `/tenants/${id}` : r.params.id ? `/tenants/${r.params.id}` : null;
  return null;
}

/** Approvers in order: ✓ decided · ● current · ○ still to come. */
function ChainLine({ r }: { r: ApprovalRequest }) {
  const { t, dir } = useI18n();
  const Arrow = dir === 'rtl' ? ArrowLeft : ArrowRight;
  const people = r.chainPeople?.length ? r.chainPeople : [{ id: r.approver.id, name: r.approver.name }];
  const step = r.step ?? 0;
  const pending = r.status === 'PENDING';
  return (
    <>
      <span className="font-semibold text-fg">{r.requester.name}</span>
      {people.map((p, i) => {
        const done = i < step || (!pending && r.status === 'APPROVED') || (!pending && i <= step && (r.history ?? []).some((h) => h.userId === p.id));
        const current = pending && i === step;
        return (
          <span key={`${p.id}-${i}`} className="inline-flex items-center gap-1.5">
            <Arrow className="size-3" aria-hidden />
            <span
              className={cn('inline-flex items-center gap-1 font-semibold', current ? 'text-warning' : done ? 'text-success' : 'text-muted')}
              title={people.length > 1 ? t.chain.stepOf.replace('{n}', String(i + 1)).replace('{m}', String(people.length)) : undefined}
            >
              {done ? <Check className="size-3" aria-hidden /> : current ? <CircleDot className="size-3" aria-hidden /> : null}
              {p.name}
            </span>
          </span>
        );
      })}
    </>
  );
}

function RequestCard({ r, box, onDecide, onDetails }: { r: ApprovalRequest; box: Box; onDecide: (r: ApprovalRequest, kind: 'approve' | 'reject' | 'cancel') => void; onDetails: (r: ApprovalRequest) => void }) {
  const { t, locale } = useI18n();
  const pending = r.status === 'PENDING';
  const href = r.status === 'APPROVED' ? resultHref(r) : null;
  const steps = r.chainPeople?.length ?? 1;
  return (
    <li className={cn('rounded-panel bg-surface p-4 shadow-e1 ring-1 ring-border/60', pending && box === 'inbox' && 'ring-highlight/60')}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="blue">{t.perm[r.permission]}</Badge>
            <Badge tone={TONE[r.status]}>{t.approvals.status[r.status]}</Badge>
            {pending && steps > 1 && <Badge tone="gray">{t.chain.stepOf.replace('{n}', String((r.step ?? 0) + 1)).replace('{m}', String(steps))}</Badge>}
          </div>
          <p className="mt-2 text-[14px] leading-snug font-bold">{r.summary[locale] ?? r.summary.ar}</p>
          <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
            <ChainLine r={r} />
            <span aria-hidden>·</span>
            <time dateTime={r.createdAt}>{fmtDateTime(r.createdAt, locale)}</time>
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 empty:hidden">
          {/* on phones the actions sit on their own row so the summary keeps the full width */}
          <Button size="sm" variant="ghost" onClick={() => onDetails(r)}>
            <FileSearch className="size-3.5" aria-hidden />
            {t.approvals.details}
          </Button>
          {pending && box === 'inbox' && (
            <>
              <Button size="sm" variant="outline" onClick={() => onDecide(r, 'reject')}>
                <X className="size-3.5" aria-hidden />
                {t.approvals.reject}
              </Button>
              <Button size="sm" onClick={() => onDecide(r, 'approve')}>
                <Check className="size-3.5" aria-hidden />
                {t.approvals.approve}
              </Button>
            </>
          )}
          {pending && box === 'mine' && (
            <Button size="sm" variant="ghost" onClick={() => onDecide(r, 'cancel')}>
              <Undo2 className="size-3.5" aria-hidden />
              {t.approvals.withdraw}
            </Button>
          )}
          {href && (
            <Link href={href}>
              <Button size="sm" variant="ghost">
                <ExternalLink className="size-3.5" aria-hidden />
                {t.common.open}
              </Button>
            </Link>
          )}
        </div>
      </div>

      {(r.decisionNote || r.error || r.decidedAt) && !pending && (
        <div className="mt-3 rounded-input bg-sunken/70 px-3 py-2 text-[12px] leading-relaxed">
          {r.decidedAt && (
            <span className="text-muted">
              {t.approvals.decidedAt}: <time dateTime={r.decidedAt}>{fmtDateTime(r.decidedAt, locale)}</time>
            </span>
          )}
          {r.decisionNote && <p className="mt-0.5">“{r.decisionNote}”</p>}
          {r.error && (
            <p className="mt-0.5 font-semibold text-danger">
              {t.approvals.failedHint} {r.error}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/** «تفاصيل الطلب»: exactly what will happen, the money involved and where the request is in the chain. */
function DetailsModal({ id, box, onClose, onDecide }: { id: string | null; box: Box; onClose: () => void; onDecide: (r: ApprovalRequest, kind: 'approve' | 'reject' | 'cancel') => void }) {
  const { t, locale } = useI18n();
  const q = useQuery({ queryKey: ['approvals', 'detail', id], enabled: !!id, queryFn: () => api<ApprovalDetails>(`/approvals/${id}`) });
  const r = q.data;
  const tx = (v: string | { ar: string; en: string }) => (typeof v === 'string' ? v : v[locale] ?? v.ar);
  const KIND = { INCLUDED: t.kind.INCLUDED, PAID: t.kind.PAID, FREE: t.kind.FREE };
  const daily = r?.details.quote?.billing === 'DAILY';
  const pending = r?.status === 'PENDING';
  const people = r?.chainPeople?.length ? r.chainPeople : r ? [{ id: r.approver.id, name: r.approver.name }] : [];
  return (
    <Modal
      open={!!id}
      onClose={onClose}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <FileSearch className="size-4 text-accent" aria-hidden />
          {t.approvals.details}
        </span>
      }
      footer={
        r && pending && box === 'inbox' ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              {t.common.close}
            </Button>
            <Button variant="outline" onClick={() => onDecide(r, 'reject')}>
              <X className="size-3.5" aria-hidden />
              {t.approvals.reject}
            </Button>
            <Button onClick={() => onDecide(r, 'approve')}>
              <Check className="size-3.5" aria-hidden />
              {t.approvals.approve}
            </Button>
          </>
        ) : (
          <Button variant="ghost" onClick={onClose}>
            {t.common.close}
          </Button>
        )
      }
    >
      {!r ? (
        q.error ? (
          <ErrorState error={q.error} onRetry={q.refetch} />
        ) : (
          <div className="grid gap-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-8 rounded-input" />
            ))}
          </div>
        )
      ) : (
        <div className="grid gap-5">
          <div className="rounded-input bg-sunken/70 px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="blue">{t.perm[r.permission]}</Badge>
              <Badge tone={TONE[r.status]}>{t.approvals.status[r.status]}</Badge>
            </div>
            <p className="mt-2 text-[15px] leading-snug font-bold">{r.summary[locale] ?? r.summary.ar}</p>
            <p className="mt-1.5 text-[12px] text-muted">
              {t.approvals.requestedBy}: <span className="font-semibold text-fg">{r.requester.name}</span> · {t.chain.requestedAt}:{' '}
              <time dateTime={r.createdAt}>{fmtDateTime(r.createdAt, locale)}</time>
            </p>
          </div>

          <section>
            <h3 className="mb-2 text-[13px] font-extrabold">{t.chain.content}</h3>
            {r.details.rows.length ? (
              <dl className="divide-y divide-border/70 overflow-hidden rounded-input ring-1 ring-border/70">
                {r.details.rows.map((row, i) => (
                  <div key={i} className="grid grid-cols-[minmax(0,10rem)_1fr] gap-3 px-3 py-2 text-[13px]">
                    <dt className="text-muted">{tx(row.label)}</dt>
                    <dd className="min-w-0 font-semibold break-words">{tx(row.value)}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="text-[13px] text-muted">{t.chain.noDetails}</p>
            )}
          </section>

          {!!r.details.spots?.length && (
            <section>
              <h3 className="mb-2 text-[13px] font-extrabold">
                {t.contracts.spots} ({fmtNumber(r.details.spots.length, locale)})
              </h3>
              <ul className="flex flex-wrap gap-1.5">
                {r.details.spots.map((sp, i) => (
                  <li key={i} className="rounded-[6px] bg-primary-soft px-2 py-1 text-[12px]">
                    <b className="font-sign">{sp.label}</b> <span className="text-muted">· {daily ? (sp.kind === 'PAID' ? t.daily.paid : t.daily.free) : KIND[sp.kind]}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {r.details.quote && r.details.quote.amount !== null && (
            <section className="grid gap-1 rounded-input bg-sunken/70 px-3.5 py-3 text-[13px]">
              {daily && (
                <p className="flex justify-between">
                  <span className="text-muted">{t.daily.days}</span>
                  <b className="font-sign">{fmtNumber(r.details.quote.days, locale)}</b>
                </p>
              )}
              <p className="flex justify-between">
                <span className="text-muted">{t.vat.value}</span>
                <b className="font-sign">{fmtMoney(r.details.quote.amount, locale)}</b>
              </p>
              <p className="flex justify-between">
                <span className="text-muted">{t.vat.vat.replace('{p}', String(r.details.quote.vatPercent))}</span>
                <b className="font-sign">{fmtMoney(r.details.quote.vatAmount, locale)}</b>
              </p>
              <p className="flex justify-between border-t border-border/70 pt-1.5">
                <span className="font-bold">{t.vat.total}</span>
                <b className="font-sign text-[15px]">{fmtMoney(r.details.quote.totalWithVat, locale)}</b>
              </p>
            </section>
          )}

          <section>
            <h3 className="mb-2 text-[13px] font-extrabold">{t.chain.title}</h3>
            <ol className="grid gap-2">
              {people.map((p, i) => {
                const h = (r.history ?? [])[i];
                const current = pending && i === (r.step ?? 0);
                return (
                  <li key={`${p.id}-${i}`} className="flex items-start gap-3 text-[13px]">
                    <span
                      className={cn(
                        'font-sign grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold',
                        h?.decision === 'APPROVED' ? 'bg-success text-white' : h?.decision === 'REJECTED' ? 'bg-danger text-white' : current ? 'bg-highlight text-highlight-ink' : 'bg-sunken text-muted',
                      )}
                    >
                      {h?.decision === 'APPROVED' ? <Check className="size-3.5" aria-hidden /> : h?.decision === 'REJECTED' ? <X className="size-3.5" aria-hidden /> : i + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="font-semibold">{p.name}</span>
                      {h ? (
                        <span className="block text-[12px] text-muted">
                          {h.decision === 'APPROVED' ? t.approvals.status.APPROVED : t.approvals.status.REJECTED} · {fmtDateTime(h.at, locale)}
                          {h.note ? ` — “${h.note}”` : ''}
                        </span>
                      ) : current ? (
                        <span className="block text-[12px] font-semibold text-warning">{t.chain.waitingFor.replace('{name}', p.name)}</span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>
          {r.error && (
            <p className="rounded-input bg-danger-soft px-3 py-2 text-[13px] font-semibold text-danger">
              {t.approvals.failedHint} {r.error}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

function Approvals() {
  const { t, locale } = useI18n();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const mounted = useMounted();
  const isAdmin = mounted && me?.role === 'ADMIN';
  const box = (['inbox', 'mine', 'all'].includes(sp.get('box') ?? '') ? sp.get('box') : 'inbox') as Box;
  const [status, setStatus] = useState<ApprovalStatus | ''>('PENDING');
  const [page, setPage] = useState(1);
  const [deciding, setDeciding] = useState<{ r: ApprovalRequest; kind: 'approve' | 'reject' | 'cancel' } | null>(null);
  const [note, setNote] = useState('');
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const counts = useQuery({ queryKey: ['approvals', 'count'], queryFn: () => api<{ pending: number; mine: number }>('/approvals/count') });
  const list = useQuery({
    queryKey: ['approvals', box, status, page],
    queryFn: () => api<{ items: ApprovalRequest[]; total: number }>('/approvals', { query: { box, status: status || undefined, page, pageSize: PAGE } }),
  });

  const setBox = (b: Box) => {
    setPage(1);
    router.replace(`${pathname}?box=${b}`, { scroll: false });
  };

  const decide = async () => {
    if (!deciding) return;
    setBusy(true);
    const { r, kind } = deciding;
    try {
      const out = await api<ApprovalRequest>(`/approvals/${r.id}/${kind}`, { method: 'POST', body: kind === 'cancel' ? {} : { note: note.trim() || undefined } });
      // in a chain, an approval that is not the last one only moves the request on
      const movedOn = kind === 'approve' && out?.status === 'PENDING';
      toast.success(movedOn ? t.chain.movedOn : kind === 'approve' ? t.approvals.approved : kind === 'reject' ? t.approvals.rejected : t.approvals.withdrawn);
      setDetailsId(null);
      // an approval changes real data: refresh everything it may have touched
      qc.invalidateQueries();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : String(e));
      qc.invalidateQueries({ queryKey: ['approvals'] });
    } finally {
      setBusy(false);
      setDeciding(null);
      setNote('');
    }
  };

  const tabs: { key: Box; label: string; count?: number }[] = [
    { key: 'inbox', label: t.approvals.inbox, count: mounted ? counts.data?.pending : undefined },
    { key: 'mine', label: t.approvals.mine, count: mounted ? counts.data?.mine : undefined },
    ...(isAdmin ? [{ key: 'all' as Box, label: t.approvals.all }] : []),
  ];
  const statuses: (ApprovalStatus | '')[] = ['PENDING', 'APPROVED', 'REJECTED', 'FAILED', 'CANCELLED', ''];

  return (
    <>
      <PageHeader title={t.approvals.title} subtitle={t.approvals.subtitle} />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label={t.approvals.title} className="inline-flex rounded-input bg-sunken p-1">
          {tabs.map((tb) => (
            <button
              key={tb.key}
              role="tab"
              type="button"
              aria-selected={box === tb.key}
              onClick={() => setBox(tb.key)}
              className={cn(
                'flex items-center gap-2 rounded-[6px] px-3 py-1.5 text-[13px] font-semibold transition-[background-color,color,box-shadow] duration-[180ms]',
                box === tb.key ? 'bg-surface text-fg shadow-e1' : 'text-muted hover:text-fg',
              )}
            >
              {tb.label}
              {!!tb.count && <span className="font-sign grid h-5 min-w-5 place-items-center rounded-full bg-highlight px-1.5 text-[11px] font-bold text-highlight-ink">{fmtNumber(tb.count, locale)}</span>}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5" aria-label={t.common.status}>
          {statuses.map((s) => (
            <button
              key={s || 'all'}
              type="button"
              aria-pressed={status === s}
              onClick={() => {
                setStatus(s);
                setPage(1);
              }}
              className={cn(
                'rounded-full px-3 py-1 text-[12px] font-semibold ring-1 transition-colors duration-[180ms]',
                status === s ? 'bg-accent text-primary-fg ring-accent' : 'bg-surface text-muted ring-border hover:text-fg',
              )}
            >
              {s ? t.approvals.status[s] : t.common.all}
            </button>
          ))}
        </div>
      </div>

      {list.error ? (
        <ErrorState error={list.error} onRetry={list.refetch} />
      ) : !list.data ? (
        <div className="grid gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-panel" />
          ))}
        </div>
      ) : list.data.items.length === 0 ? (
        <EmptyState icon={<ClipboardCheck className="size-6" />} title={box === 'inbox' && status === 'PENDING' ? t.approvals.emptyInbox : t.approvals.empty} />
      ) : (
        <>
          <ul className="grid gap-3">
            {list.data.items.map((r) => (
              <RequestCard key={r.id} r={r} box={box} onDecide={(r, kind) => setDeciding({ r, kind })} onDetails={(r) => setDetailsId(r.id)} />
            ))}
          </ul>
          {list.data.total > PAGE && <Pager page={page} pageSize={PAGE} total={list.data.total} onPage={setPage} />}
        </>
      )}

      <DetailsModal id={detailsId} box={box} onClose={() => setDetailsId(null)} onDecide={(r, kind) => { setDetailsId(null); setDeciding({ r, kind }); }} />
      <Modal
        open={!!deciding}
        onClose={() => !busy && setDeciding(null)}
        title={deciding?.kind === 'approve' ? t.approvals.approve : deciding?.kind === 'reject' ? t.approvals.reject : t.approvals.withdraw}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeciding(null)} disabled={busy}>
              {t.common.cancel}
            </Button>
            <Button variant={deciding?.kind === 'reject' ? 'danger' : 'primary'} onClick={decide} disabled={busy}>
              {deciding?.kind === 'approve' ? t.approvals.approve : deciding?.kind === 'reject' ? t.approvals.reject : t.approvals.withdraw}
            </Button>
          </>
        }
      >
        {deciding && (
          <div className="grid gap-4">
            <div className="rounded-input bg-sunken/70 px-3 py-2.5">
              <p className="text-[11px] font-bold text-muted">{t.perm[deciding.r.permission]}</p>
              <p className="mt-1 text-[14px] font-bold">{deciding.r.summary[locale] ?? deciding.r.summary.ar}</p>
              <p className="mt-1 text-[12px] text-muted">
                {t.approvals.requestedBy}: <span className="font-semibold text-fg">{deciding.r.requester.name}</span>
              </p>
            </div>
            {deciding.kind !== 'cancel' && (
              <Field label={t.approvals.note}>
                <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              </Field>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}

export default function ApprovalsPage() {
  return (
    <Suspense>
      <Approvals />
    </Suspense>
  );
}
