'use client';

import { Suspense, use } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { fmtDate, fmtMoney, fmtNumber, tenantName } from '@/lib/format';
import type { Contract } from '@/lib/types';
import { DocFacts, DocSection, DocTable, PrintDoc, docLang, docT } from '@/components/print-doc';

function ContractDoc({ id }: { id: string }) {
  const sp = useSearchParams();
  const lang = docLang(sp.get('lang'));
  const t = docT(lang);
  const { data: c } = useQuery({ queryKey: ['contract', id], queryFn: () => api<Contract & { tenant: { officeUnits?: string | null } }>(`/contracts/${id}`) });
  // the server already hides money from users without financial access; the option can only hide more
  const finance = sp.get('finance') === '1' && c?.annualAmount !== null && c?.annualAmount !== undefined;

  const rows = [
    ...(c?.spots ?? []).map((s) => [
      lang === 'ar' ? s.spot.floor.nameAr : s.spot.floor.nameEn,
      <b key="l" className="font-sign">{s.spot.label}</b>,
      t.kind[s.kind],
      ...(finance ? [s.kind === 'PAID' ? fmtMoney(s.annualPrice, lang) : '—'] : []),
    ]),
    ...(c?.allocations ?? []).map((a) => [
      lang === 'ar' ? a.floor.nameAr : a.floor.nameEn,
      <b key="q" className="font-sign">×{a.quantity}</b>,
      t.kind[a.kind],
      ...(finance ? [a.kind === 'PAID' ? fmtMoney(Number(a.annualPrice) * a.quantity, lang) : '—'] : []),
    ]),
  ];
  const count = (c?.spots?.length ?? 0) + (c?.allocations?.reduce((a, x) => a + x.quantity, 0) ?? 0);

  return (
    <PrintDoc lang={lang} title={t.report.pdfTitle} reference={c?.number} ready={Boolean(c)}>
      {c && (
        <>
          <DocFacts
            items={[
              [t.report.preparedFor, tenantName(c.tenant, lang)],
              [t.tenants.code, c.tenant.code ?? '—'],
              [t.common.status, t.contractStatus[c.status]],
              ...(c.billing === 'DAILY' ? ([[t.common.type, t.daily.title]] as [string, React.ReactNode][]) : []),
              [t.report.contractPeriod, `${fmtDate(c.startDate, lang)} – ${fmtDate(c.endDate, lang)}${c.billing === 'DAILY' ? ` (${fmtNumber(Math.round((Date.parse(c.endDate) - Date.parse(c.startDate)) / 86_400_000) + 1, lang)} ${t.common.days})` : ''}`],
              [t.report.remaining, c.status === 'ACTIVE' ? `${fmtNumber(Math.max(0, c.daysLeft), lang)} ${t.common.days}` : '—'],
              [t.report.spotsHeld, fmtNumber(count, lang)],
              ...(c.ejarNumber ? ([[t.ejar.number, <span key="e" dir="ltr">{c.ejarNumber}</span>]] as [string, React.ReactNode][]) : []),
            ]}
          />

          <DocSection title={t.contracts.spots}>
            <DocTable
              head={[t.report.floor, t.floors.spot, t.report.kind, ...(finance ? [t.report.price] : [])]}
              rows={rows}
              foot={finance ? [t.report.total, fmtNumber(count, lang), '', fmtMoney(c.annualAmount, lang)] : undefined}
            />
          </DocSection>

          {finance && (
            <DocSection title={c.billing === 'DAILY' ? t.vat.value : t.contracts.annual}>
              <div className="grid grid-cols-3 gap-4">
                <div className="rounded-[8px] bg-[#f3f4f2] px-5 py-4">
                  <p className="text-[12px] font-semibold text-[#5b6168]">{c.billing === 'DAILY' ? t.vat.value : t.contracts.annual}</p>
                  <p className="font-sign mt-1 text-[22px] font-bold">{fmtMoney(c.annualAmount, lang)}</p>
                </div>
                <div className="rounded-[8px] bg-[#f3f4f2] px-5 py-4">
                  <p className="text-[12px] font-semibold text-[#5b6168]">{t.vat.vat.replace('{p}', String(Number(c.annualAmount) ? Math.round((Number(c.vatAmount ?? 0) / Number(c.annualAmount)) * 1000) / 10 : 15))}</p>
                  <p className="font-sign mt-1 text-[22px] font-bold">{fmtMoney(Number(c.vatAmount ?? 0), lang)}</p>
                </div>
                <div className="rounded-[8px] bg-[#eef2fb] px-5 py-4">
                  <p className="text-[12px] font-semibold text-[#5b6168]">{t.vat.total}</p>
                  <p className="font-sign mt-1 text-[22px] font-bold text-[#1446a0]">{fmtMoney(Number(c.annualAmount) + Number(c.vatAmount ?? 0), lang)}</p>
                </div>
              </div>
            </DocSection>
          )}

          {c.status === 'TERMINATED' && c.terminatedAt && (
            <DocSection title={t.contracts.terminateTitle}>
              <p className="text-[13px]">
                {t.contracts.terminatedOn} {fmtDate(c.terminatedAt, lang)}: {c.terminationReason}
              </p>
            </DocSection>
          )}
          {c.notes && (
            <DocSection title={t.common.notes}>
              <p className="text-[13px] whitespace-pre-wrap">{c.notes}</p>
            </DocSection>
          )}
        </>
      )}
    </PrintDoc>
  );
}

export default function ContractPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <ContractDoc id={id} />
    </Suspense>
  );
}
