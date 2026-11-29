'use client';

import { useState, type ReactNode } from 'react';
import { fmtMoney, fmtMonth, fmtNumber, floorName, tenantName } from '@/lib/format';
import { cn } from './ui';
import { useI18n } from './providers';

export interface Overview {
  byFloor: { code: string; nameAr: string; nameEn: string; capacity: number; withUnit: number; paid: number; free: number; expiring: number; expired: number; available: number; reserved: number; rate: number; revenue: number | null }[];
  kinds: { withUnit: number; paid: number; free: number };
  timeline: { month: string; contracts: number; amount: number | null }[];
  topTenants: { id: string; nameAr: string; nameEn: string | null; code: string | null; spots: number; amount: number | null }[];
  totals: { contracts: number; revenue: number | null };
}

/** Series order validated for colour-vision separation (light + dark): with unit · paid · expiring · free · available. */
const SERIES = [
  { key: 'withUnit', color: 'var(--st-rented)' },
  { key: 'paid', color: 'var(--st-paid)' },
  { key: 'expiring', color: 'var(--st-expiring)' },
  { key: 'free', color: 'var(--st-free)' },
  { key: 'available', color: 'var(--st-available)' },
] as const;
type SeriesKey = (typeof SERIES)[number]['key'];

/** Hover tooltip shared by every chart (follows the pointer, stays inside the card). */
function useTip() {
  const [tip, setTip] = useState<{ x: number; y: number; body: ReactNode } | null>(null);
  const bind = (body: ReactNode) => ({
    onPointerMove: (e: React.PointerEvent) => {
      const box = (e.currentTarget as Element).closest('[data-chart]')!.getBoundingClientRect();
      setTip({ x: e.clientX - box.left, y: e.clientY - box.top, body });
    },
    onPointerLeave: () => setTip(null),
  });
  const node = tip && (
    <div
      role="tooltip"
      className="glass pointer-events-none absolute z-10 min-w-36 rounded-input px-3 py-2 text-[12px] shadow-e2"
      style={{ insetInlineStart: 0, top: 0, transform: `translate(${Math.max(8, tip.x + 14)}px, ${Math.max(8, tip.y - 12)}px)` }}
    >
      {tip.body}
    </div>
  );
  return { bind, node };
}

function ChartCard({ title, children, legend, className }: { title: string; children: ReactNode; legend?: ReactNode; className?: string }) {
  return (
    <section data-chart className={cn('relative rounded-panel bg-surface p-4 shadow-e1 sm:p-5', className)} aria-label={title}>
      <h3 className="text-[14px] font-extrabold">{title}</h3>
      {legend && <div className="mt-2">{legend}</div>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Swatch({ color }: { color: string }) {
  return <span className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} aria-hidden />;
}

/** Stacked horizontal bars: each level's capacity split by rent type. */
export function OccupancyByFloor({ data }: { data: Overview['byFloor'] }) {
  const { t, locale } = useI18n();
  const { bind, node } = useTip();
  const label: Record<SeriesKey, string> = { withUnit: t.status.RENTED_UNIT, paid: t.status.RENTED_PAID, expiring: t.status.EXPIRING, free: t.status.RENTED_FREE, available: t.status.AVAILABLE };
  return (
    <ChartCard
      title={t.report.occupancyByFloor}
      legend={
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <Swatch color={s.color} />
              {label[s.key]}
            </li>
          ))}
        </ul>
      }
    >
      <ul className="space-y-3">
        {data.map((f) => {
          const used = SERIES.reduce((a, s) => a + f[s.key], 0);
          // each level reads against its own capacity; over-capacity extends the bar and marks the capacity line
          const scale = Math.max(1, f.capacity, used);
          return (
            <li key={f.code} className="grid grid-cols-[minmax(0,9rem)_1fr_3.5rem] items-center gap-3">
              <span className="truncate text-[12px] font-semibold" title={floorName(f, locale)}>
                {floorName(f, locale)}
              </span>
              <div className="relative h-3.5">
                {/* capacity guide */}
                <span className="absolute inset-y-0 start-0 rounded-[4px] bg-sunken" style={{ width: `${(f.capacity / scale) * 100}%` }} aria-hidden />
                <div className="relative flex h-full gap-[2px]" style={{ width: `${(used / scale) * 100}%` }}>
                  {SERIES.filter((s) => f[s.key] > 0).map((s, i, arr) => (
                    <span
                      key={s.key}
                      className={cn('h-full', i === 0 && 'rounded-s-[4px]', i === arr.length - 1 && 'rounded-e-[4px]')}
                      style={{ flex: f[s.key], background: s.color }}
                      {...bind(
                        <>
                          <p className="font-bold">{floorName(f, locale)}</p>
                          <p className="mt-0.5 flex items-center gap-1.5">
                            <Swatch color={s.color} />
                            {label[s.key]}: <b className="font-sign">{fmtNumber(f[s.key], locale)}</b>
                          </p>
                          <p className="text-muted">
                            {t.dashboard.capacity}: <span className="font-sign">{fmtNumber(f.capacity, locale)}</span>
                          </p>
                        </>,
                      )}
                    />
                  ))}
                </div>
                {used > f.capacity && <span className="absolute -inset-y-1 w-0.5 rounded-full bg-danger" style={{ insetInlineStart: `${(f.capacity / scale) * 100}%` }} title={t.dashboard.capacity} aria-hidden />}
              </div>
              <span className={cn('font-sign text-end text-[13px] font-bold', f.rate > 100 && 'text-danger')}>{fmtNumber(f.rate, locale, 1)}%</span>
            </li>
          );
        })}
      </ul>
      {node}
    </ChartCard>
  );
}

/** Rent types: three figures with their share — a headline, not a pie. */
export function RentTypes({ kinds }: { kinds: Overview['kinds'] }) {
  const { t, locale } = useI18n();
  const total = Math.max(1, kinds.withUnit + kinds.paid + kinds.free);
  const rows = [
    { key: 'withUnit', label: t.status.RENTED_UNIT, value: kinds.withUnit, color: 'var(--st-rented)' },
    { key: 'paid', label: t.status.RENTED_PAID, value: kinds.paid, color: 'var(--st-paid)' },
    { key: 'free', label: t.status.RENTED_FREE, value: kinds.free, color: 'var(--st-free)' },
  ];
  return (
    <ChartCard title={t.report.rentTypes}>
      <div className="flex h-3.5 gap-[2px]" role="img" aria-label={rows.map((r) => `${r.label} ${r.value}`).join(', ')}>
        {rows
          .filter((r) => r.value > 0)
          .map((r, i, arr) => (
            <span key={r.key} title={`${r.label}: ${r.value}`} className={cn('h-full', i === 0 && 'rounded-s-[4px]', i === arr.length - 1 && 'rounded-e-[4px]')} style={{ flex: r.value, background: r.color }} />
          ))}
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-3">
        {rows.map((r) => (
          <div key={r.key}>
            <dt className="flex items-center gap-1.5 text-[12px] text-muted">
              <Swatch color={r.color} />
              <span className="truncate">{r.label}</span>
            </dt>
            <dd className="font-sign mt-1 text-[22px] leading-none font-bold">{fmtNumber(r.value, locale)}</dd>
            <dd className="mt-1 text-[12px] text-muted">{fmtNumber((r.value / total) * 100, locale, 1)}%</dd>
          </div>
        ))}
      </dl>
    </ChartCard>
  );
}

/** Contract expiries per month (single series). */
export function ExpiryTimeline({ data }: { data: Overview['timeline'] }) {
  const { t, locale } = useI18n();
  const { bind, node } = useTip();
  const max = Math.max(1, ...data.map((m) => m.contracts));
  return (
    <ChartCard title={t.report.expiries}>
      <div className="flex h-40 items-end gap-1.5 border-b border-border/70" role="img" aria-label={t.report.expiries}>
        {data.map((m) => (
          <div key={m.month} className="flex h-full flex-1 flex-col items-center justify-end gap-1" {...bind(
            <>
              <p className="font-bold">{fmtMonth(m.month, locale)}</p>
              <p>
                {t.dashboard.contractsCount}: <b className="font-sign">{fmtNumber(m.contracts, locale)}</b>
              </p>
              {m.amount !== null && <p className="text-muted">{fmtMoney(m.amount, locale)}</p>}
            </>,
          )}>
            {m.contracts > 0 && <span className="font-sign text-[11px] font-bold text-muted">{fmtNumber(m.contracts, locale)}</span>}
            <span className="w-full max-w-7 rounded-t-[4px] bg-[var(--st-expiring)]" style={{ height: `${(m.contracts / max) * 82}%`, minHeight: m.contracts ? 3 : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1.5">
        {data.map((m, i) => (
          <span key={m.month} className="flex-1 text-center text-[10px] text-muted">
            {i % 2 === 0 ? fmtMonth(m.month, locale) : ''}
          </span>
        ))}
      </div>
      {node}
    </ChartCard>
  );
}

/** Single-series horizontal bars (top tenants / revenue by floor). */
export function RankBars({ title, rows, format }: { title: string; rows: { key: string; label: string; value: number }[]; format: (n: number) => string }) {
  const { bind, node } = useTip();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ChartCard title={title}>
      <ul className="space-y-2.5">
        {rows.map((r) => (
          <li key={r.key} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3" {...bind(
            <>
              <p className="font-bold">{r.label}</p>
              <p className="font-sign">{format(r.value)}</p>
            </>,
          )}>
            <span className="truncate text-[12px] font-semibold" title={r.label}>
              {r.label}
            </span>
            <span className="h-3 rounded-e-[4px] bg-accent" style={{ width: `${(r.value / max) * 100}%`, minWidth: r.value ? 3 : 0 }} />
            <span className="font-sign text-[12px] font-bold">{format(r.value)}</span>
          </li>
        ))}
      </ul>
      {node}
    </ChartCard>
  );
}

export function TopTenants({ data }: { data: Overview['topTenants'] }) {
  const { t, locale } = useI18n();
  return <RankBars title={t.report.topTenants} rows={data.map((x) => ({ key: x.id, label: tenantName(x, locale), value: x.spots }))} format={(n) => fmtNumber(n, locale)} />;
}

export function RevenueByFloor({ data }: { data: Overview['byFloor'] }) {
  const { t, locale } = useI18n();
  return (
    <RankBars
      title={t.report.revenueByFloor}
      rows={data.filter((f) => (f.revenue ?? 0) > 0).map((f) => ({ key: f.code, label: floorName(f, locale), value: f.revenue ?? 0 }))}
      format={(n) => fmtMoney(n, locale)}
    />
  );
}
