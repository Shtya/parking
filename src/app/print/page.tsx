'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { fmtDate, fmtMoney, fmtNumber } from '@/lib/format';
import { DocSection, DocTable, PrintDoc, docLang, docT } from '@/components/print-doc';

type Row = Record<string, string | number | boolean | null>;
interface Result {
  total: number;
  rows: Row[];
  summary: Record<string, number | null>;
}

/** Printable report with the same filters as the reports table (type = spots | contracts | tenants). */
function PrintReport() {
  const sp = useSearchParams();
  const lang = docLang(sp.get('lang'));
  const t = docT(lang);
  const raw = sp.get('type') ?? 'contracts';
  // older links: expiring = contracts ending within 60 days; occupancy = spots overview
  const type = raw === 'expiring' ? 'contracts' : raw === 'occupancy' ? 'spots' : (raw as 'spots' | 'contracts' | 'tenants');
  const params: Record<string, string> = { lang };
  sp.forEach((v, k) => {
    if (!['type', 'lang', 'page', 'pageSize', 'noprint'].includes(k)) params[k] = v;
  });
  if (raw === 'expiring') params.expiringWithinDays = '60';
  if (raw === 'contracts' && !params.status) params.status = 'ACTIVE';
  const { data } = useQuery({ queryKey: ['print', type, params], queryFn: () => api<Result>(`/reports/${type}`, { query: { ...params, pageSize: 5000 } }) });
  // the export dialog can leave the financial columns out (finance=0)
  const money = sp.get('finance') !== '0' && data?.summary.amount !== null && data?.summary.amount !== undefined;

  const title = type === 'spots' ? t.report.spotsReport : type === 'tenants' ? t.report.tenantsReport : raw === 'expiring' ? t.reports.expiring : t.report.contractsReport;
  const filterNote = Object.entries(params)
    .filter(([k]) => !['lang', 'sort', 'dir', 'flag', 'noprint', 'finance'].includes(k))
    .map(([k, v]) => `${k}: ${v}`)
    .join(' · ');

  let head: string[] = [];
  let rows: React.ReactNode[][] = [];
  let foot: React.ReactNode[] | undefined;
  if (data && type === 'spots') {
    head = [t.report.floor, t.floors.spot, t.report.status, t.report.tenant, t.floors.contract, t.floors.end, t.floors.daysLeft, ...(money ? [t.report.price] : [])];
    rows = data.rows.map((r) => [
      String(r.floor), <b key="l" className="font-sign">{String(r.label)}</b>, t.status[r.status as keyof typeof t.status] ?? String(r.status),
      String(r.tenant || '—'), String(r.contract ?? '—'), fmtDate(r.end as string | null, lang), fmtNumber(r.daysLeft as number | null, lang),
      ...(money ? [r.contractId ? fmtMoney(r.price as number | null, lang) : '—'] : []),
    ]);
    foot = [t.report.total, fmtNumber(data.summary.spots, lang), '', '', '', '', '', ...(money ? [fmtMoney(data.summary.amount, lang)] : [])];
  } else if (data && type === 'contracts') {
    head = [t.contracts.number, t.report.tenant, t.report.status, t.contracts.start, t.contracts.end, t.floors.daysLeft, t.contracts.spots, ...(money ? [t.contracts.annual] : [])];
    rows = data.rows.map((r) => [
      <b key="n" className="font-sign">{String(r.number)}</b>, String(r.tenant), t.contractStatus[r.status as keyof typeof t.contractStatus] ?? String(r.status),
      fmtDate(r.start as string, lang), fmtDate(r.end as string, lang), fmtNumber(r.daysLeft as number, lang), fmtNumber(r.count as number, lang),
      ...(money ? [fmtMoney(r.amount as number | null, lang)] : []),
    ]);
    foot = [t.report.total, `${fmtNumber(data.total, lang)}`, '', '', '', '', fmtNumber(data.summary.spots, lang), ...(money ? [fmtMoney(data.summary.amount, lang)] : [])];
  } else if (data) {
    head = [t.report.tenant, t.tenants.code, t.tenants.repPhone, t.tenants.contracts, t.tenants.spots, t.tenants.nextExpiry, ...(money ? [t.contracts.annual] : [])];
    rows = data.rows.map((r) => [
      String(r.name), String(r.code ?? '—'), <span key="p" dir="ltr">{String(r.phone ?? '—')}</span>, fmtNumber(r.contracts as number, lang),
      fmtNumber(r.spots as number, lang), fmtDate(r.nextExpiry as string | null, lang), ...(money ? [fmtMoney(r.amount as number | null, lang)] : []),
    ]);
    foot = [t.report.total, `${fmtNumber(data.total, lang)}`, '', '', fmtNumber(data.summary.spots, lang), '', ...(money ? [fmtMoney(data.summary.amount, lang)] : [])];
  }

  return (
    <PrintDoc
      lang={lang}
      title={title}
      ready={Boolean(data)}
      subtitle={
        <p className="text-[12px] text-[#5b6168]">
          {fmtNumber(data?.total ?? 0, lang)} {t.report.rows}
          {filterNote && ` · ${t.report.filters}: ${filterNote}`}
        </p>
      }
    >
      <DocSection title={t.report.table}>
        <DocTable head={head} rows={rows} foot={foot} />
      </DocSection>
    </PrintDoc>
  );
}

export default function PrintPage() {
  return (
    <Suspense>
      <PrintReport />
    </Suspense>
  );
}
