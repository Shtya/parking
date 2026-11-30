'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Plus, Search, Trash2, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDate, fmtNumber, tenantName } from '@/lib/format';
import type { Paged, TenantListItem } from '@/lib/types';
import { Badge, Button, Card, Checkbox, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, Table, Td, Th, cn } from '@/components/ui';
import { useI18n, usePerm } from '@/components/providers';
import { ArchiveDialog } from '@/components/record-dialogs';
import { TenantFormModal } from '@/components/tenant-form';
import { Pager } from '@/components/pager';

export default function TenantsPage() {
  const { t, locale } = useI18n();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const { perm } = usePerm();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [archiving, setArchiving] = useState(false);
  const archived = status === 'ARCHIVED';
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['tenants', q, status, page],
    queryFn: () => api<Paged<TenantListItem>>('/tenants', { query: { q, status: archived ? undefined : status, archived: archived ? 'true' : undefined, page, pageSize: 25 } }),
    placeholderData: (prev) => prev,
  });
  const canDelete = perm('tenants.delete') && !archived;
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
        title={t.tenants.title}
        subtitle={t.tenants.subtitle}
        actions={
          <>
            {canDelete && picked.size > 0 && (
              <Button variant="danger" onClick={() => setArchiving(true)}>
                <Trash2 className="size-4" />
                {t.archive.deleteTenants} ({fmtNumber(picked.size, locale)})
              </Button>
            )}
            {perm('tenants.create') && (
              <Button onClick={() => setCreating(true)}>
                <Plus className="size-4" />
                {t.tenants.new}
              </Button>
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
                setPage(1);
              }}
              placeholder={t.common.search}
              className="col-span-2 min-w-56 flex-1"
            />
          <Select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
              setPicked(new Set());
            }}
            className="w-full sm:w-40"
          >
            <option value="">{t.common.all}</option>
            <option value="ACTIVE">{t.tenants.active}</option>
            <option value="INACTIVE">{t.tenants.inactive}</option>
            <option value="ARCHIVED">{t.archive.showArchived}</option>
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
          <EmptyState icon={<Users className="size-5" />} title={t.common.noData} />
        ) : (
          <>
            {/* mobile: re-composed as name → spots → expiry */}
            <ul className="divide-y divide-border/70 md:hidden">
              {data.items.map((x) => (
                <li key={x.id} className={cn('flex items-center', picked.has(x.id) && 'bg-danger-soft/40')}>
                  {canDelete && (
                    <span className="ps-4">
                      <Checkbox label="" srLabel={tenantName(x, locale)} checked={picked.has(x.id)} onChange={(c) => toggle(x.id, c)} />
                    </span>
                  )}
                  <Link href={`/tenants/${x.id}`} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3.5 active:bg-sunken">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{tenantName(x, locale)}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                        {x.code && <span className="font-sign font-bold text-accent">{x.code}</span>}
                        {x.nextExpiry && <span>{fmtDate(x.nextExpiry, locale)}</span>}
                        {x.belowMinimum && <Badge tone="amber">{t.tenants.belowMin}</Badge>}
                      </span>
                    </span>
                    <span className="font-sign text-[1.5rem] leading-none font-bold">{fmtNumber(x.spotCount, locale)}</span>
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
                  <Th>{t.common.name}</Th>
                  <Th>{t.tenants.code}</Th>
                  <Th>{t.tenants.units}</Th>
                  <Th>{t.tenants.spots}</Th>
                  <Th>{t.tenants.contacts}</Th>
                  <Th>{t.tenants.nextExpiry}</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((x) => (
                  <tr key={x.id} className={picked.has(x.id) ? 'bg-danger-soft/40' : 'hover:bg-surface-2/50'}>
                    {canDelete && (
                      <Td>
                        <Checkbox label="" srLabel={tenantName(x, locale)} checked={picked.has(x.id)} onChange={(c) => toggle(x.id, c)} />
                      </Td>
                    )}
                    <Td>
                      <Link href={`/tenants/${x.id}`} className="font-medium hover:text-primary">
                        {tenantName(x, locale)}
                      </Link>
                      {locale === 'ar' && x.nameEn && x.nameEn !== x.nameAr && (
                        <p className="text-xs text-muted" dir="ltr">
                          {x.nameEn}
                        </p>
                      )}
                    </Td>
                    <Td>{x.code ? <span className="font-sign font-bold text-accent">{x.code}</span> : '—'}</Td>
                    <Td className="max-w-40 truncate text-xs text-muted" title={x.officeUnits ?? ''}>
                      {x.officeUnits ?? '—'}
                    </Td>
                    <Td>
                      <span className="font-sign text-[17px] font-bold">{fmtNumber(x.spotCount, locale)}</span>
                      {x.unnumberedSpots > 0 && (
                        <span className="ms-1 text-xs text-muted">
                          ({fmtNumber(x.numberedSpots, locale)} + {fmtNumber(x.unnumberedSpots, locale)})
                        </span>
                      )}
                      {x.belowMinimum && (
                        <Badge tone="amber" className="ms-2">
                          <AlertTriangle className="size-3" />
                          {t.tenants.belowMin}
                        </Badge>
                      )}
                    </Td>
                    <Td className="text-xs">
                      {x.primaryContact ? (
                        <>
                          {x.primaryContact.name}
                          <p className="text-muted" dir="ltr">
                            {x.primaryContact.phone ?? x.primaryContact.email}
                          </p>
                        </>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap">
                      {x.nextExpiry ? (
                        <>
                          {fmtDate(x.nextExpiry, locale)}{' '}
                          {x.daysToExpiry !== null && x.daysToExpiry <= 60 && (
                            <Badge tone={x.daysToExpiry <= 7 ? 'red' : 'amber'}>
                              {x.daysToExpiry} {t.common.days}
                            </Badge>
                          )}
                        </>
                      ) : (
                        '—'
                      )}
                    </Td>
                    <Td>
                      {x.needsReview && <Badge tone="amber">{t.contracts.needsReview}</Badge>}
                      {x.status === 'INACTIVE' && <Badge tone="gray">{t.tenants.inactive}</Badge>}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
      <TenantFormModal open={creating} onClose={() => setCreating(false)} />
      <ArchiveDialog
        open={archiving}
        onClose={() => setArchiving(false)}
        kind="tenants"
        ids={[...picked]}
        label={t.archive.selected.replace('{n}', fmtNumber(picked.size, locale))}
        onDone={() => setPicked(new Set())}
      />
    </>
  );
}
