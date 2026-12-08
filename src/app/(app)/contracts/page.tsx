'use client';

import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, FileText, FileWarning, Plus, Search, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDate, fmtMoney, fmtNumber, tenantName } from '@/lib/format';
import type { Contract, ContractStatus, Paged } from '@/lib/types';
import { Badge, Button, Card, Checkbox, ContractStatusBadge, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, Table, Td, Th, cn } from '@/components/ui';
import { useI18n, usePerm } from '@/components/providers';
import { ArchiveDialog } from '@/components/record-dialogs';
import { Pager } from '@/components/pager';

const STATUSES: ContractStatus[] = ['ACTIVE', 'DRAFT', 'EXPIRED', 'RENEWED', 'TERMINATED'];

function ContractsList() {
  const { t, locale } = useI18n();
  const sp = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [expiring, setExpiring] = useState(sp.get('expiring') ?? '');
  const [review, setReview] = useState(sp.get('needsReview') ?? '');
  // (dashboard links here with needsReview=ejar for contracts without the Ejar copy)
  const [page, setPage] = useState(1);
  const { perm } = usePerm();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [archiving, setArchiving] = useState(false);
  const archived = status === 'ARCHIVED';
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['contracts', q, status, expiring, review, page],
    queryFn: () =>
      api<Paged<Contract>>('/contracts', {
        query: {
          q, status: archived ? undefined : status, archived: archived ? 'true' : undefined, expiringWithinDays: expiring,
          needsReview: review === 'ejar' ? undefined : review, ejarMissing: review === 'ejar' ? 'true' : undefined, page, pageSize: 25,
        },
      }),
    placeholderData: (p) => p,
  });
  const reset = () => {
    setPage(1);
    setPicked(new Set());
  };
  const canDelete = perm('contracts.delete') && !archived;
  const pageIds = data?.items.map((x) => x.id) ?? [];
  const allPicked = pageIds.length > 0 && pageIds.every((id) => picked.has(id));
  const toggle = (id: string, on: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  return (
    <>
      <PageHeader
        title={t.contracts.title}
        subtitle={t.contracts.subtitle}
        actions={
          <>
            {canDelete && picked.size > 0 && (
              <Button variant="danger" onClick={() => setArchiving(true)}>
                <Trash2 className="size-4" />
                {t.archive.deleteContracts} ({fmtNumber(picked.size, locale)})
              </Button>
            )}
            {perm('contracts.create') && (
              <>
                <Link href="/contracts/new?type=daily">
                  <Button variant="outline">
                    <CalendarDays className="size-4" />
                    {t.daily.newButton}
                  </Button>
                </Link>
                <Link href="/contracts/new">
                  <Button>
                    <Plus className="size-4" />
                    {t.contracts.new}
                  </Button>
                </Link>
              </>
            )}
          </>
        }
      />
      <Card>
        <div className="grid grid-cols-2 gap-2 border-b border-border p-3 sm:flex sm:flex-wrap">
          <Input icon={<Search />}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                reset();
              }}
              placeholder={t.common.search}
              className="col-span-2 min-w-56 flex-1"
            />
          <Select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              reset();
            }}
            className="w-full sm:w-40"
          >
            <option value="">
              {t.common.status}: {t.common.all}
            </option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t.contractStatus[s]}
              </option>
            ))}
            <option value="ARCHIVED">{t.archive.showArchived}</option>
          </Select>
          <Select
            value={expiring}
            onChange={(e) => {
              setExpiring(e.target.value);
              reset();
            }}
            className="w-full sm:w-48"
          >
            <option value="">{t.contracts.expiringFilter} —</option>
            {[7, 30, 60, 90, 180].map((d) => (
              <option key={d} value={d}>
                {t.contracts.expiringFilter} {d} {t.common.days}
              </option>
            ))}
          </Select>
          <Select
            value={review}
            onChange={(e) => {
              setReview(e.target.value);
              reset();
            }}
            className="w-full sm:w-44"
          >
            <option value="">
              {t.contracts.needsReview}: {t.common.all}
            </option>
            <option value="true">{t.contracts.needsReview}</option>
            <option value="false">✓</option>
            <option value="ejar">{t.ejar.missingBadge}</option>
          </Select>
        </div>
        {error ? (
          <ErrorState error={error} onRetry={refetch} />
        ) : isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : !data?.items.length ? (
          <EmptyState icon={<FileText className="size-5" />} title={t.common.noData} />
        ) : (
          <>
            {/* phone: one card per contract — number, tenant, status, end date, spots, amount */}
            <ul className="divide-y divide-border/70 md:hidden">
              {data.items.map((c) => (
                <li key={c.id} className={cn('flex items-center', picked.has(c.id) && 'bg-danger-soft/40')}>
                  {canDelete && (
                    <span className="ps-4">
                      <Checkbox label="" srLabel={c.number} checked={picked.has(c.id)} onChange={(on) => toggle(c.id, on)} />
                    </span>
                  )}
                  <Link href={`/contracts/${c.id}`} className="flex min-w-0 flex-1 items-start gap-3 px-4 py-3.5 active:bg-sunken">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-sign text-[15px] font-bold text-accent">{c.number}</span>
                        <ContractStatusBadge status={c.status} daysLeft={c.daysLeft} />
                      </span>
                      <span className="mt-0.5 block truncate text-[14px] font-semibold">{tenantName(c.tenant, locale)}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                        <span>
                          {fmtDate(c.endDate, locale)}
                          {c.status === 'ACTIVE' && <span className={c.daysLeft <= 30 ? ' text-danger' : ''}> · {fmtNumber(c.daysLeft, locale)} {t.common.days}</span>}
                        </span>
                        {c.needsReview && <Badge tone="amber">{t.contracts.needsReview}</Badge>}
                        {c.status === 'ACTIVE' && c.hasEjar === false && <Badge tone="gray">{t.ejar.missingBadge}</Badge>}
                      </span>
                    </span>
                    <span className="shrink-0 text-end">
                      <span className="font-sign block text-[20px] leading-none font-bold">{fmtNumber(c.spotCount, locale)}</span>
                      <span className="mt-1 block text-[11px] whitespace-nowrap text-muted">{fmtMoney(c.annualAmount, locale)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <Table className="hidden md:block">
              <thead>
                <tr>
                  {canDelete && (
                    <Th className="w-10">
                      <Checkbox label="" srLabel={t.archive.selectAll} checked={allPicked} onChange={(c) => setPicked(c ? new Set([...picked, ...pageIds]) : new Set([...picked].filter((id) => !pageIds.includes(id))))} />
                    </Th>
                  )}
                  <Th>{t.contracts.number}</Th>
                  <Th>{t.contracts.tenant}</Th>
                  <Th>{t.common.status}</Th>
                  <Th>{t.contracts.start}</Th>
                  <Th>{t.contracts.end}</Th>
                  <Th>{t.contracts.spots}</Th>
                  <Th>{t.contracts.annual}</Th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((c) => (
                  <tr key={c.id} className={picked.has(c.id) ? 'bg-danger-soft/40' : 'hover:bg-surface-2/50'}>
                    {canDelete && (
                      <Td>
                        <Checkbox label="" srLabel={c.number} checked={picked.has(c.id)} onChange={(on) => toggle(c.id, on)} />
                      </Td>
                    )}
                    <Td>
                      <Link href={`/contracts/${c.id}`} className="font-medium text-primary hover:underline">
                        {c.number}
                      </Link>
                      {c.needsReview && (
                        <Badge tone="amber" className="ms-2">
                          {t.contracts.needsReview}
                        </Badge>
                      )}
                      {c.status === 'ACTIVE' && c.hasEjar === false && (
                        <Badge tone="gray" className="ms-2">
                          <FileWarning className="size-3" aria-hidden />
                          {t.ejar.missingBadge}
                        </Badge>
                      )}
                    </Td>
                    <Td className="max-w-72 truncate">
                      <Link href={`/tenants/${c.tenant.id}`} className="hover:text-primary">
                        {tenantName(c.tenant, locale)}
                      </Link>
                    </Td>
                    <Td>
                      <span className="flex flex-wrap items-center gap-1">
                        <ContractStatusBadge status={c.status} daysLeft={c.daysLeft} />
                        {c.billing === 'DAILY' && <Badge tone="amber">{t.daily.badge}</Badge>}
                      </span>
                    </Td>
                    <Td className="whitespace-nowrap">{fmtDate(c.startDate, locale)}</Td>
                    <Td className="whitespace-nowrap">
                      {fmtDate(c.endDate, locale)}
                      {c.status === 'ACTIVE' && c.billing !== 'DAILY' && (
                        <p className={c.daysLeft <= 30 ? 'text-xs text-red-600' : 'text-xs text-muted'}>
                          {fmtNumber(c.daysLeft, locale)} {t.common.days}
                        </p>
                      )}
                    </Td>
                    <Td className="tabular-nums">{fmtNumber(c.spotCount, locale)}</Td>
                    <Td className="whitespace-nowrap tabular-nums">{fmtMoney(c.annualAmount, locale)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
      <ArchiveDialog
        open={archiving}
        onClose={() => setArchiving(false)}
        kind="contracts"
        ids={[...picked]}
        label={data?.items.filter((c) => picked.has(c.id)).map((c) => c.number).join('، ') || t.archive.selected.replace('{n}', fmtNumber(picked.size, locale))}
        onDone={() => setPicked(new Set())}
      />
    </>
  );
}

export default function ContractsPage() {
  return (
    <Suspense>
      <ContractsList />
    </Suspense>
  );
}
