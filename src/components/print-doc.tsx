'use client';

import { useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { api } from '@/lib/api';
import { dictionaries, type Dict, type Locale } from '@/lib/i18n';
import type { Settings } from '@/lib/types';
import { Button } from './ui';

/** A4 document shell for client-facing reports (browser "Save as PDF" keeps Arabic shaping and RTL exact). */
export function PrintDoc({
  lang, title, reference, subtitle, ready, children,
}: {
  lang: Locale;
  title: string;
  reference?: string;
  subtitle?: ReactNode;
  ready: boolean;
  children: ReactNode;
}) {
  const t = dictionaries[lang];
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/settings') });
  const issued = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'long' }).format(new Date());
  useEffect(() => {
    if (ready && settings.data) {
      // ?noprint=1 shows the document without opening the print dialog (preview / testing)
      if (new URLSearchParams(window.location.search).has('noprint')) return;
      document.title = `${title}${reference ? ` — ${reference}` : ''}`;
      const id = setTimeout(() => window.print(), 500);
      return () => clearTimeout(id);
    }
  }, [ready, settings.data, title, reference]);

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="print-doc min-h-dvh bg-[#e9eae6] py-8 print:bg-white print:py-0">
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] justify-end px-4">
        <Button onClick={() => window.print()}>
          <Printer className="size-4" />
          {t.common.print}
        </Button>
      </div>
      <article className="mx-auto flex min-h-[297mm] max-w-[210mm] flex-col bg-white px-4 py-6 text-[#16191c] sm:px-[16mm] sm:py-[14mm] shadow-xl print:min-h-0 print:max-w-none print:p-0 print:shadow-none">
        {/* letterhead */}
        <header className="flex items-start justify-between gap-6 border-b-[3px] border-[#1446a0] pb-5">
          <div className="flex items-center gap-3">
            <span className="font-sign grid size-12 place-items-center rounded-[8px] bg-[#1446a0] text-[28px] leading-none font-extrabold text-white">P</span>
            <div>
              <p className="text-[16px] font-extrabold">{settings.data?.buildingName[lang] ?? ' '}</p>
              <p className="text-[12px] text-[#5b6168]">{t.appName}</p>
            </div>
          </div>
          <div className="text-end">
            <h1 className="text-[22px] leading-tight font-extrabold text-[#1446a0]">{title}</h1>
            {reference && (
              <p className="mt-1 text-[12px] text-[#5b6168]">
                {t.report.reference}: <b className="font-sign inline-block text-[14px] whitespace-nowrap text-[#16191c]" dir="ltr">{reference}</b>
              </p>
            )}
            <p className="text-[12px] text-[#5b6168]">
              {t.report.issued}: {issued}
            </p>
          </div>
        </header>
        {subtitle && <div className="mt-5">{subtitle}</div>}
        <main className="mt-6 flex-1">{ready ? children : <p className="text-[#5b6168]">{t.common.loading}</p>}</main>
        <footer className="mt-10 flex break-inside-avoid items-end justify-between gap-6 border-t border-[#d9dcd6] pt-4 text-[11px] text-[#5b6168]">
          <p className="max-w-[60%]">{t.report.confidential}</p>
          <div className="text-center">
            <div className="mb-1 h-10 w-44 border-b border-[#9aa0a6]" />
            {t.report.signature}
          </div>
        </footer>
      </article>
    </div>
  );
}

/** Label/value grid used in the documents. */
export function DocFacts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[8px] border border-[#d9dcd6] bg-[#d9dcd6] sm:grid-cols-3 print:grid-cols-3">
      {items.map(([k, v]) => (
        <div key={k} className="bg-white px-4 py-3">
          <dt className="text-[11px] font-semibold text-[#5b6168]">{k}</dt>
          <dd className="mt-1 text-[14px] font-bold">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DocSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="mb-3 flex break-after-avoid items-center gap-2 text-[14px] font-extrabold text-[#1446a0]">
        <span className="h-4 w-1 rounded-full bg-[#1446a0]" aria-hidden />
        {title}
      </h2>
      {children}
    </section>
  );
}

const short = (c: ReactNode) => typeof c === 'string' && c.length <= 24;

export function DocTable({ head, rows, foot }: { head: string[]; rows: ReactNode[][]; foot?: ReactNode[] }) {
  // wide tables (7+ columns) use a smaller type so every column fits the A4 width
  const dense = head.length >= 7;
  return (
    <table className={`doc-table w-full border-collapse ${dense ? 'text-[10.5px]' : 'text-[12px]'}`}>
      <thead>
        <tr className="bg-[#1446a0] text-white">
          {head.map((h) => (
            <th key={h} className={`py-2 text-start font-bold first:rounded-ss-[6px] last:rounded-se-[6px] ${dense ? 'px-1.5' : 'px-2.5'}`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="break-inside-avoid odd:bg-white even:bg-[#f3f4f2]">
            {r.map((c, j) => (
              <td key={j} className={`border-b border-[#e4e6e1] py-1.5 align-top ${dense ? 'px-1.5' : 'px-2.5'} ${short(c) ? 'whitespace-nowrap' : 'break-words'}`}>
                {c}
              </td>
            ))}
          </tr>
        ))}
        {foot && (
          <tr className="doc-total break-inside-avoid bg-[#eef2fb] font-bold">
            {foot.map((c, j) => (
              <td key={j} className="px-2.5 py-2 whitespace-nowrap">
                {c}
              </td>
            ))}
          </tr>
        )}
      </tbody>
    </table>
  );
}

export const docT = (lang: Locale): Dict => dictionaries[lang];
export const docLang = (v: string | null): Locale => (v === 'en' ? 'en' : 'ar');
