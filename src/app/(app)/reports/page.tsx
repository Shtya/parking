'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Download, FileSpreadsheet, FileText, RotateCcw, Search } from 'lucide-react';
import { api, download, isApprovalPending } from '@/lib/api';
import { fmtDate, fmtMoney, fmtNumber, floorName, tenantName } from '@/lib/format';
import { SPOT_KINDS, SPOT_STATUSES, type ContractStatus, type Floor, type Paged, type SpotKind, type SpotStatus, type TenantListItem } from '@/lib/types';
import { Badge, Button, Card, ContractStatusBadge, DateInput, EmptyState, ErrorState, Input, Modal, PageHeader, Select, Skeleton, StatusBadge, Table, Td, Th, cn } from '@/components/ui';
import { useI18n, usePerm } from '@/components/providers';
import { Pager } from '@/components/pager';
import { ExpiryTimeline, OccupancyByFloor, RentTypes, RevenueByFloor, TopTenants, type Overview } from '@/components/report-charts';

type ReportType = 'spots' | 'contracts' | 'tenants';
type Filters = Record<string, string>;
const EMPTY: Filters = {};
const DEFAULT_SORT: Record<ReportType, string> = { spots: 'floor', contracts: 'end', tenants: 'name' };
const CONTRACT_STATUSES: ContractStatus[] = ['ACTIVE', 'DRAFT', 'EXPIRED', 'RENEWED', 'TERMINATED'];

interface Result<T> {
  total: number;
  page: number;
  pageSize: number;
  rows: T[];
  summary: Record<string, number | null>;
}
interface SpotRow {
  id: string; floorCode: string; floor: string; label: string; unnumbered: boolean; quantity: number; status: SpotStatus; kind: SpotKind | null; designationReason: string | null;
  tenantId: string | null; tenant: string; contractId: string | null; contract: string | null; start: string | null; end: string | null; daysLeft: number | null; price: number | null;
}
interface ContractRow {
  id: string; number: string; tenantId: string; tenant: string; status: ContractStatus; start: string; end: string; daysLeft: number; count: number;
  included: number; paid: number; free: number; spots: string; amount: number | null; needsReview: boolean; hasEjar: boolean; archived: boolean;
}
interface TenantRow {
  id: string; name: string; code: string | null; units: string | null; phone: string | null; email: string | null; contracts: number; spots: number; minSpots: number;
  belowMinimum: boolean; nextExpiry: string | null; daysToExpiry: number | null; amount: number | null; archived: boolean;
}

export default function ReportsPage() {
  const { t, locale } = useI18n();
  const { perm } = usePerm();
  const finance = perm('finance.view');
  const [type, setType] = useState<ReportType>('spots');
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [sort, setSort] = useState(DEFAULT_SORT.spots);
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  // one export dialog: format · language · with or without the financial columns
  const [exportOpen, setExportOpen] = useState(false);
  const [exp, setExp] = useState<{ format: 'excel' | 'pdf'; lang: 'ar' | 'en'; finance: boolean }>({ format: 'excel', lang: 'ar', finance: true });

  const overview = useQuery({ queryKey: ['report', 'overview'], queryFn: () => api<Overview>('/reports/overview') });
  const floors = useQuery({ queryKey: ['floors'], queryFn: () => api<Floor[]>('/floors') });
  const tenants = useQuery({ queryKey: ['tenants', 'all'], queryFn: () => api<Paged<TenantListItem>>('/tenants', { query: { pageSize: 500 } }) });

  const query = useMemo(() => ({ ...filters, sort, dir, page, pageSize: 50, lang: locale }), [filters, sort, dir, page, locale]);
  const result = useQuery({
    queryKey: ['report', type, query],
    queryFn: () => api<Result<unknown>>(`/reports/${type}`, { query }),
    placeholderData: (p) => p,
  });

  const set = (k: string, v: string) => {
    setFilters((f) => {
      const n = { ...f };
      if (v) n[k] = v;
      else delete n[k];
      return n;
    });
    setPage(1);
  };
  const switchType = (r: ReportType) => {
    setType(r);
    setFilters(EMPTY);
    setSort(DEFAULT_SORT[r]);
    setDir('asc');
    setPage(1);
  };
  const sortBy = (k: string) => {
    if (sort === k) setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSort(k);
      setDir('asc');
    }
    setPage(1);
  };
  const runExport = async () => {
    const fin = finance && exp.finance ? '1' : '0';
    if (exp.format === 'pdf') {
      window.open(`/print?${new URLSearchParams({ type, ...filters, sort, dir, lang: exp.lang, finance: fin })}`, '_blank', 'noopener');
      setExportOpen(false);
      return;
    }
    setBusy('excel');
    try {
      await download(`/reports/${type}.xlsx`, { ...filters, sort, dir, lang: exp.lang, finance: fin });
      setExportOpen(false);
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const Choice = <V extends string | boolean>({ label, value, options, onChange }: { label: string; value: V; options: { v: V; label: string; icon?: React.ReactNode }[]; onChange: (v: V) => void }) => (
    <fieldset>
      <legend className="mb-1.5 text-[13px] font-semibold text-fg/85">{label}</legend>
      <div className="grid grid-cols-2 gap-1 rounded-input bg-sunken p-1" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o.v)}
            type="button"
            role="radio"
            aria-checked={value === o.v}
            onClick={() => onChange(o.v)}
            className={cn(
              'flex h-9 items-center justify-center gap-1.5 rounded-[6px] text-[13px] font-semibold transition-[background-color,color,box-shadow] duration-[180ms]',
              value === o.v ? 'bg-surface text-fg shadow-e1' : 'text-muted hover:text-fg',
            )}
          >
            {o.icon}
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );

  const SortTh = ({ k, children, className }: { k: string; children: React.ReactNode; className?: string }) => (
    <Th className={className}>
      <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1 font-inherit hover:text-fg" aria-sort={sort === k ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
        {children}
        {sort === k && (dir === 'asc' ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
      </button>
    </Th>
  );

  const tenantSelect = (
    <Select value={filters.tenantId ?? ''} onChange={(e) => set('tenantId', e.target.value)} className="w-full sm:w-56" searchable aria-label={t.report.tenant}>
      <option value="">{t.report.anyTenant}</option>
      {tenants.data?.items.map((x) => (
        <option key={x.id} value={x.id}>
          {tenantName(x, locale)}
          {x.code ? ` (${x.code})` : ''}
        </option>
      ))}
    </Select>
  );
  const floorSelect = (
    <Select value={filters.floor ?? ''} onChange={(e) => set('floor', e.target.value)} className="w-full sm:w-48" aria-label={t.report.floor}>
      <option value="">{t.report.anyFloor}</option>
      {floors.data?.map((f) => (
        <option key={f.code} value={f.code}>
          {floorName(f, locale)}
        </option>
      ))}
    </Select>
  );
  const kindSelect = (
    <Select value={filters.kind ?? ''} onChange={(e) => set('kind', e.target.value)} className="w-full sm:w-44" aria-label={t.report.kind}>
      <option value="">{t.report.anyKind}</option>
      {SPOT_KINDS.map((k) => (
        <option key={k} value={k}>
          {t.kind[k]}
        </option>
      ))}
    </Select>
  );
  const dates = (fromKey: string, toKey: string, fromLabel: string, toLabel: string) => (
    <>
      <DateInput value={filters[fromKey] ?? ''} onChange={(e) => set(fromKey, e.target.value)} placeholder={fromLabel} className="w-full sm:w-40" aria-label={fromLabel} />
      <DateInput value={filters[toKey] ?? ''} onChange={(e) => set(toKey, e.target.value)} placeholder={toLabel} className="w-full sm:w-40" aria-label={toLabel} />
    </>
  );

  const r = result.data;
  return (
    <>
      <PageHeader title={t.reports.title} subtitle={t.reports.subtitle} />

      {/* ── charts ── */}
      <h2 className="mb-3 text-[15px] font-extrabold">{t.report.overview}</h2>
      {overview.error ? (
        <ErrorState error={overview.error} onRetry={overview.refetch} />
      ) : !overview.data ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-64 rounded-panel" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <OccupancyByFloor data={overview.data.byFloor} />
          <div className="grid gap-4">
            <RentTypes kinds={overview.data.kinds} />
            <ExpiryTimeline data={overview.data.timeline} />
          </div>
          <TopTenants data={overview.data.topTenants} />
          {finance ? <RevenueByFloor data={overview.data.byFloor} /> : null}
        </div>
      )}

      {/* ── detailed table with filters ── */}
      <div className="mt-8 mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-extrabold">{t.report.table}</h2>
          <div role="tablist" aria-label={t.report.type} className="mt-2 inline-flex rounded-input bg-sunken p-1">
            {(['spots', 'contracts', 'tenants'] as const).map((k) => (
              <button
                key={k}
                role="tab"
                type="button"
                aria-selected={type === k}
                onClick={() => switchType(k)}
                className={cn('rounded-[6px] px-3 py-1.5 text-[13px] font-semibold transition-colors duration-[180ms]', type === k ? 'bg-surface text-fg shadow-e1' : 'text-muted hover:text-fg')}
              >
                {k === 'spots' ? t.report.spotsReport : k === 'contracts' ? t.report.contractsReport : t.report.tenantsReport}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => {
              setExp((x) => ({ ...x, lang: locale, finance }));
              setExportOpen(true);
            }}
          >
            <Download className="size-3.5" />
            {t.exporter.button}
          </Button>
        </div>
        <Modal
          open={exportOpen}
          onClose={() => !busy && setExportOpen(false)}
          title={`${t.exporter.title} — ${type === 'spots' ? t.report.spotsReport : type === 'contracts' ? t.report.contractsReport : t.report.tenantsReport}`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setExportOpen(false)} disabled={!!busy}>
                {t.common.cancel}
              </Button>
              <Button onClick={runExport} loading={busy === 'excel'}>
                <Download className="size-3.5" />
                {t.exporter.go}
              </Button>
            </>
          }
        >
          <div className="grid gap-4">
            <Choice
              label={t.exporter.format}
              value={exp.format}
              onChange={(format) => setExp({ ...exp, format })}
              options={[
                { v: 'excel', label: 'Excel', icon: <FileSpreadsheet className="size-3.5" aria-hidden /> },
                { v: 'pdf', label: 'PDF', icon: <FileText className="size-3.5" aria-hidden /> },
              ]}
            />
            <Choice
              label={t.exporter.language}
              value={exp.lang}
              onChange={(lang) => setExp({ ...exp, lang })}
              options={[
                { v: 'ar', label: t.exporter.arabic },
                { v: 'en', label: t.exporter.english },
              ]}
            />
            {finance ? (
              <Choice
                label={t.exporter.finance}
                value={exp.finance}
                onChange={(v) => setExp({ ...exp, finance: v })}
                options={[
                  { v: true, label: t.exporter.withFinance },
                  { v: false, label: t.exporter.withoutFinance },
                ]}
              />
            ) : (
              <p className="rounded-input bg-sunken/70 px-3 py-2 text-[12px] text-muted">{t.exporter.noFinanceAccess}</p>
            )}
          </div>
        </Modal>
      </div>

      <Card>
        <div className="grid grid-cols-2 gap-2 border-b border-border p-3 sm:flex sm:flex-wrap sm:items-center" role="group" aria-label={t.report.filters}>
          <Input icon={<Search />} value={filters.q ?? ''} onChange={(e) => set('q', e.target.value)} placeholder={type === 'spots' ? t.report.search : t.common.search} className="col-span-2 min-w-56 flex-1" />
          {type === 'spots' && (
            <>
              {floorSelect}
              <Select value={filters.status ?? ''} onChange={(e) => set('status', e.target.value)} className="w-full sm:w-48" aria-label={t.report.status}>
                <option value="">{t.report.anyStatus}</option>
                <option value="RENTED">{t.status.RENTED}</option>
                {SPOT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t.status[s]}
                  </option>
                ))}
              </Select>
              {kindSelect}
              {tenantSelect}
              {dates('endFrom', 'endTo', t.report.endFrom, t.report.endTo)}
            </>
          )}
          {type === 'contracts' && (
            <>
              <Select value={filters.status ?? ''} onChange={(e) => set('status', e.target.value)} className="w-full sm:w-40" aria-label={t.report.status}>
                <option value="">{t.report.anyStatus}</option>
                {CONTRACT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t.contractStatus[s]}
                  </option>
                ))}
              </Select>
              {tenantSelect}
              {floorSelect}
              {kindSelect}
              {dates('endFrom', 'endTo', t.report.endFrom, t.report.endTo)}
              <Select value={filters.flag ?? ''} onChange={(e) => {
                const v = e.target.value;
                setFilters((f) => {
                  const n = { ...f };
                  delete n.needsReview;
                  delete n.ejarMissing;
                  delete n.flag;
                  if (v === 'review') Object.assign(n, { needsReview: 'true', flag: v });
                  if (v === 'ejar') Object.assign(n, { ejarMissing: 'true', flag: v });
                  if (v === 'archived') Object.assign(n, { archived: 'true', flag: v });
                  else delete n.archived;
                  return n;
                });
                setPage(1);
              }} className="w-full sm:w-44" aria-label={t.report.review}>
                <option value="">—</option>
                <option value="review">{t.contracts.needsReview}</option>
                <option value="ejar">{t.ejar.missingBadge}</option>
                <option value="archived">{t.report.archived}</option>
              </Select>
            </>
          )}
          {type === 'tenants' && (
            <>
              <Select value={filters.belowMinimum ?? ''} onChange={(e) => set('belowMinimum', e.target.value)} className="w-full sm:w-44" aria-label={t.report.belowMinimum}>
                <option value="">—</option>
                <option value="true">{t.report.belowMinimum}</option>
              </Select>
              <Select value={filters.withContracts ?? ''} onChange={(e) => set('withContracts', e.target.value)} className="w-full sm:w-48" aria-label={t.report.withContracts}>
                <option value="">—</option>
                <option value="true">{t.report.withContracts}</option>
                <option value="false">✕ {t.report.withContracts}</option>
              </Select>
              <Select value={filters.archived ?? ''} onChange={(e) => set('archived', e.target.value)} className="w-full sm:w-36" aria-label={t.report.archived}>
                <option value="">{t.archive.active}</option>
                <option value="true">{t.archive.showArchived}</option>
                <option value="all">{t.common.all}</option>
              </Select>
            </>
          )}
          {Object.keys(filters).length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => switchType(type)}>
              <RotateCcw className="size-3.5" />
              {t.report.reset}
            </Button>
          )}
        </div>

        {/* summary line */}
        {r && (
          <p className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border/70 px-4 py-2.5 text-[13px] text-muted">
            <span>
              <b className="font-sign text-fg">{fmtNumber(r.total, locale)}</b> {t.report.rows}
            </span>
            {type === 'spots' && (
              <>
                <span>
                  {t.status.RENTED}: <b className="font-sign text-fg">{fmtNumber(r.summary.rented, locale)}</b>
                </span>
                <span>
                  {t.report.available}: <b className="font-sign text-fg">{fmtNumber(r.summary.available, locale)}</b>
                </span>
                <span>
                  {t.report.reserved}: <b className="font-sign text-fg">{fmtNumber(r.summary.reserved, locale)}</b>
                </span>
              </>
            )}
            {type !== 'tenants' && type !== 'spots' && (
              <span>
                {t.contracts.spots}: <b className="font-sign text-fg">{fmtNumber(r.summary.spots, locale)}</b>
              </span>
            )}
            <span>
              {t.report.total}: <b className="font-sign text-fg">{fmtMoney(r.summary.amount, locale)}</b>
            </span>
          </p>
        )}

        {result.error ? (
          <ErrorState error={result.error} onRetry={result.refetch} />
        ) : !r ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : !r.rows.length ? (
          <EmptyState title={t.report.noRows} />
        ) : (
          <>
            <Table>
              {type === 'spots' && (
                <>
                  <thead>
                    <tr>
                      <SortTh k="floor">{t.report.floor}</SortTh>
                      <SortTh k="label">{t.floors.spot}</SortTh>
                      <SortTh k="status">{t.report.status}</SortTh>
                      <SortTh k="tenant">{t.report.tenant}</SortTh>
                      <SortTh k="contract">{t.floors.contract}</SortTh>
                      <SortTh k="end">{t.floors.end}</SortTh>
                      <SortTh k="daysLeft">{t.floors.daysLeft}</SortTh>
                      <SortTh k="price">{t.report.price}</SortTh>
                    </tr>
                  </thead>
                  <tbody>
                    {(r.rows as SpotRow[]).map((x) => (
                      <tr key={x.id} className="hover:bg-surface-2/50">
                        <Td className="whitespace-nowrap text-[13px]">{x.floor}</Td>
                        <Td className="font-sign font-bold">
                          <Link href={`/floors/${x.floorCode}`} className="hover:text-accent">
                            {x.label}
                          </Link>
                        </Td>
                        <Td>
                          <StatusBadge status={x.status} />
                          {x.kind && x.status === 'EXPIRING' && <span className="ms-1 text-[11px] text-muted">{t.kind[x.kind]}</span>}
                          {x.designationReason && <p className="mt-0.5 max-w-48 truncate text-[11px] text-muted" title={x.designationReason}>{x.designationReason}</p>}
                        </Td>
                        <Td className="max-w-64 truncate">
                          {x.tenantId ? (
                            <Link href={`/tenants/${x.tenantId}`} className="hover:text-accent">
                              {x.tenant}
                            </Link>
                          ) : (
                            '—'
                          )}
                        </Td>
                        <Td>
                          {x.contractId ? (
                            <Link href={`/contracts/${x.contractId}`} className="font-sign font-bold text-accent hover:underline">
                              {x.contract}
                            </Link>
                          ) : (
                            '—'
                          )}
                        </Td>
                        <Td className="whitespace-nowrap">{fmtDate(x.end, locale)}</Td>
                        <Td className={cn('font-sign', x.daysLeft !== null && x.daysLeft < 0 && 'text-danger', x.daysLeft !== null && x.daysLeft >= 0 && x.daysLeft <= 60 && 'text-warning')}>{fmtNumber(x.daysLeft, locale)}</Td>
                        <Td className="whitespace-nowrap tabular-nums">{x.contractId ? fmtMoney(x.price, locale) : '—'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </>
              )}
              {type === 'contracts' && (
                <>
                  <thead>
                    <tr>
                      <SortTh k="number">{t.contracts.number}</SortTh>
                      <SortTh k="tenant">{t.report.tenant}</SortTh>
                      <SortTh k="status">{t.report.status}</SortTh>
                      <SortTh k="start">{t.contracts.start}</SortTh>
                      <SortTh k="end">{t.contracts.end}</SortTh>
                      <SortTh k="count">{t.contracts.spots}</SortTh>
                      <Th>{t.report.kind}</Th>
                      <SortTh k="amount">{t.contracts.annual}</SortTh>
                    </tr>
                  </thead>
                  <tbody>
                    {(r.rows as ContractRow[]).map((x) => (
                      <tr key={x.id} className="hover:bg-surface-2/50">
                        <Td>
                          <Link href={`/contracts/${x.id}`} className="font-sign font-bold text-accent hover:underline">
                            {x.number}
                          </Link>
                          {!x.hasEjar && x.status === 'ACTIVE' && (
                            <Badge tone="gray" className="ms-1.5">
                              {t.ejar.missingBadge}
                            </Badge>
                          )}
                        </Td>
                        <Td className="max-w-64 truncate">
                          <Link href={`/tenants/${x.tenantId}`} className="hover:text-accent">
                            {x.tenant}
                          </Link>
                        </Td>
                        <Td>
                          <ContractStatusBadge status={x.status} daysLeft={x.daysLeft} />
                        </Td>
                        <Td className="whitespace-nowrap">{fmtDate(x.start, locale)}</Td>
                        <Td className="whitespace-nowrap">{fmtDate(x.end, locale)}</Td>
                        <Td className="font-sign font-bold" title={x.spots}>
                          {fmtNumber(x.count, locale)}
                        </Td>
                        <Td className="text-[12px] whitespace-nowrap text-muted">
                          {[x.included && `${t.report.withUnit} ${x.included}`, x.paid && `${t.report.paid} ${x.paid}`, x.free && `${t.report.free} ${x.free}`].filter(Boolean).join(' · ')}
                        </Td>
                        <Td className="whitespace-nowrap tabular-nums">{fmtMoney(x.amount, locale)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </>
              )}
              {type === 'tenants' && (
                <>
                  <thead>
                    <tr>
                      <SortTh k="name">{t.report.tenant}</SortTh>
                      <SortTh k="code">{t.tenants.code}</SortTh>
                      <Th>{t.report.contactInfo}</Th>
                      <SortTh k="contracts">{t.tenants.contracts}</SortTh>
                      <SortTh k="spots">{t.tenants.spots}</SortTh>
                      <SortTh k="nextExpiry">{t.tenants.nextExpiry}</SortTh>
                      <SortTh k="amount">{t.contracts.annual}</SortTh>
                    </tr>
                  </thead>
                  <tbody>
                    {(r.rows as TenantRow[]).map((x) => (
                      <tr key={x.id} className="hover:bg-surface-2/50">
                        <Td className="max-w-64 truncate">
                          <Link href={`/tenants/${x.id}`} className="font-semibold hover:text-accent">
                            {x.name}
                          </Link>
                          {x.archived && (
                            <Badge tone="red" className="ms-1.5">
                              {t.report.archived}
                            </Badge>
                          )}
                        </Td>
                        <Td className="font-sign font-bold text-accent">{x.code ?? '—'}</Td>
                        <Td className="text-[12px]" dir="ltr">
                          {x.phone ?? '—'}
                          {x.email && <p className="text-muted">{x.email}</p>}
                        </Td>
                        <Td className="font-sign">{fmtNumber(x.contracts, locale)}</Td>
                        <Td>
                          <span className="font-sign font-bold">{fmtNumber(x.spots, locale)}</span>
                          {x.belowMinimum && (
                            <Badge tone="amber" className="ms-1.5">
                              {t.tenants.belowMin}
                            </Badge>
                          )}
                        </Td>
                        <Td className="whitespace-nowrap">{fmtDate(x.nextExpiry, locale)}</Td>
                        <Td className="whitespace-nowrap tabular-nums">{fmtMoney(x.amount, locale)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </>
              )}
            </Table>
            <Pager page={page} pageSize={r.pageSize} total={r.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
