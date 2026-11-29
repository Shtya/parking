'use client';

import { Suspense, use } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { fmtDate, fmtMoney, fmtNumber, tenantName } from '@/lib/format';
import type { AllocationLine, Contract, ContractSpotLine } from '@/lib/types';
import { DocFacts, DocSection, DocTable, PrintDoc, docLang, docT } from '@/components/print-doc';

interface TenantDoc {
  id: string;
  nameAr: string;
  nameEn: string | null;
  code: string | null;
  officeUnits: string | null;
  email: string | null;
  phone: string | null;
  minSpots: number;
  contracts: (Omit<Contract, 'spots' | 'allocations'> & { spots: ContractSpotLine[]; allocations: AllocationLine[] })[];
}

function Doc({ id }: { id: string }) {
  const sp = useSearchParams();
  const lang = docLang(sp.get('lang'));
  const t = docT(lang);
  const { data: x } = useQuery({ queryKey: ['tenant', id], queryFn: () => api<TenantDoc>(`/tenants/${id}`) });
  const active = x?.contracts.filter((c) => c.status === 'ACTIVE' || c.status === 'DRAFT') ?? [];
  const finance = sp.get('finance') === '1' && active.every((c) => c.annualAmount !== null);
  const count = (c: TenantDoc['contracts'][number]) => c.spots.length + c.allocations.reduce((a, y) => a + y.quantity, 0);
  const totalSpots = active.reduce((a, c) => a + count(c), 0);
  const totalAmount = active.reduce((a, c) => a + Number(c.annualAmount ?? 0), 0);
  const floor = (f: { nameAr: string; nameEn: string }) => (lang === 'ar' ? f.nameAr : f.nameEn);

  return (
    <PrintDoc lang={lang} title={t.report.tenantPdfTitle} reference={x?.code ?? undefined} ready={Boolean(x)}>
      {x && (
        <>
          <DocFacts
            items={[
              [t.tenants.nameAr, tenantName(x, lang)],
              [t.tenants.units, x.officeUnits ?? '—'],
              [t.report.spotsHeld, `${fmtNumber(totalSpots, lang)} (${t.tenants.minSpots}: ${fmtNumber(x.minSpots, lang)})`],
              [t.tenants.repEmail, <span key="e" dir="ltr">{x.email ?? '—'}</span>],
              [t.tenants.repPhone, <span key="p" dir="ltr">{x.phone ?? '—'}</span>],
              [t.dashboard.activeContracts, fmtNumber(active.length, lang)],
            ]}
          />

          <DocSection title={t.tenants.contracts}>
            <DocTable
              head={[t.contracts.number, t.common.status, t.report.contractPeriod, t.contracts.spots, ...(finance ? [t.contracts.annual] : [])]}
              rows={active.map((c) => [
                <b key="n" className="font-sign">{c.number}</b>,
                t.contractStatus[c.status],
                `${fmtDate(c.startDate, lang)} – ${fmtDate(c.endDate, lang)}`,
                fmtNumber(count(c), lang),
                ...(finance ? [fmtMoney(c.annualAmount, lang)] : []),
              ])}
              foot={finance ? [t.report.total, '', '', fmtNumber(totalSpots, lang), fmtMoney(totalAmount, lang)] : undefined}
            />
          </DocSection>

          <DocSection title={t.contracts.spots}>
            <DocTable
              head={[t.report.floor, t.floors.spot, t.report.kind, t.contracts.number]}
              rows={active.flatMap((c) => [
                ...c.spots.map((s) => [floor(s.spot.floor), <b key="l" className="font-sign">{s.spot.label}</b>, t.kind[s.kind], c.number]),
                ...c.allocations.map((a) => [floor(a.floor), <b key="q" className="font-sign">×{a.quantity}</b>, t.kind[a.kind], c.number]),
              ])}
            />
          </DocSection>
        </>
      )}
    </PrintDoc>
  );
}

export default function TenantPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense>
      <Doc id={id} />
    </Suspense>
  );
}
