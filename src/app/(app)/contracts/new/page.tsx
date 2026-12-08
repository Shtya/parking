'use client';

import Link from 'next/link';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Lock, ArrowLeft, Building2, CalendarDays, Check, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { api, ApiError, isApprovalPending } from '@/lib/api';
import { floorName, fmtMoney, MONEY_HIDDEN, fmtNumber, isoToday, tenantName } from '@/lib/format';
import { SPOT_KINDS, SPOT_STATUSES, type Contract, type Floor, type FloorMap, type MapSpot, type Paged, type Settings, type SpotKind, type SpotStatus, type SpotType, type TenantListItem } from '@/lib/types';
import { Badge, Button, Card, CardHeader, Checkbox, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea, cn, DateInput } from '@/components/ui';
import { FloorMapCanvas, SeatGrid } from '@/components/floor-map';
import { Counter } from '@/components/motion-bits';
import { useCan, usePerm, useI18n } from '@/components/providers';
import { EjarUpload, needsEjar, type UploadedFile } from '@/components/ejar-upload';
import { TenantFormModal } from '@/components/tenant-form';

interface SpotRow {
  id: string;
  label: string;
  type: SpotType;
  status: SpotStatus;
  floor: { code: string; nameAr: string; nameEn: string; level: number };
}
interface Line {
  spotId: string;
  kind: SpotKind;
  price: string;
}
interface Alloc {
  floorCode: string;
  quantity: number;
  kind: SpotKind;
  price: string;
}

/** Days of a booking, both ends included (same day = 1). */
function bookingDays(start: string, end: string) {
  const d = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  return Number.isFinite(d) && d > 0 ? d : 0;
}

function addYear(d: string) {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCFullYear(x.getUTCFullYear() + 1);
  x.setUTCDate(x.getUTCDate() - 1);
  return x.toISOString().slice(0, 10);
}

/** The floor plan as a picker: available spots toggle into the contract. */
function PlanPicker({ code, chosen, onToggle }: { code: string; chosen: Set<string>; onToggle: (id: string) => void }) {
  const { t } = useI18n();
  const map = useQuery({ queryKey: ['floor', code], queryFn: () => api<FloorMap>(`/floors/${code}`) });
  const svgPath = map.data?.floor.svgPath;
  const plan = useQuery({
    queryKey: ['plan', svgPath],
    enabled: Boolean(svgPath) && map.data?.floor.planKind !== 'image',
    staleTime: Infinity,
    queryFn: async () => (await fetch(svgPath!).then((r) => r.text())).replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, ''),
  });
  const visible = useMemo(() => new Set<SpotStatus>(SPOT_STATUSES), []);
  const empty = useMemo(() => new Map(), []);
  if (!map.data) return <Skeleton className="h-[380px] rounded-sheet" />;
  const f = map.data.floor;
  const pick = (s: MapSpot) => (s.status === 'AVAILABLE' ? onToggle(s.id) : toast.info(`${s.label}: ${t.status[s.status]}`));
  if (!f.viewBox || !f.svgPath)
    return (
      <SeatGrid spots={map.data.spots} selectedId={null} multiSelected={chosen} highlight={null} visibleStatuses={visible} onSpotClick={pick} />
    );
  return (
    <div className="h-[clamp(320px,52dvh,520px)]">
      <FloorMapCanvas
        viewBox={f.viewBox}
        planSvg={plan.data ?? null}
        planImage={f.planKind === 'image' ? f.svgPath : null}
        spots={map.data.spots.filter((s) => s.geometry)}
        geometryOverride={empty}
        selectedId={null}
        multiSelected={chosen}
        highlight={null}
        visibleStatuses={visible}
        editMode={false}
        onSpotClick={pick}
      />
    </div>
  );
}

function Steps({ done, label }: { done: [boolean, boolean]; label: string }) {
  const { t } = useI18n();
  const steps = [t.contracts.step1, t.contracts.step2, t.contracts.step3];
  const current = !done[0] ? 0 : !done[1] ? 1 : 2;
  return (
    <ol className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2" aria-label={label}>
      {steps.map((s, i) => {
        const complete = i < 2 && done[i as 0 | 1];
        return (
          <li key={s} className="flex items-center gap-3" aria-current={i === current ? 'step' : undefined}>
            <span
              className={cn(
                'font-sign grid size-7 place-items-center rounded-full text-[13px] font-bold transition-colors duration-[450ms]',
                complete ? 'bg-success text-white' : i === current ? 'bg-accent text-primary-fg' : 'bg-sunken text-muted',
              )}
            >
              {complete ? <Check className="size-4" aria-hidden /> : i + 1}
            </span>
            <span className={cn('text-[14px] font-bold', i === current ? 'text-fg' : 'text-muted')}>{s}</span>
            {i < 2 && <span className="h-px w-8 bg-border-strong" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}

function NewContractForm() {
  const { t, locale } = useI18n();
  const can = useCan();
  const { perm, loaded } = usePerm();
  // only hide money once we know the user may not see it (no stars flash while loading)
  const finance = perm('finance.view') || !loaded;
  const router = useRouter();
  const qc = useQueryClient();
  const sp = useSearchParams();
  // «عقد مواقف الدور الثاني»: visitor floor, booked by the day
  const daily = sp.get('type') === 'daily';

  const tenants = useQuery({ queryKey: ['tenants', 'all'], queryFn: () => api<Paged<TenantListItem>>('/tenants', { query: { pageSize: 500, status: 'ACTIVE' } }) });
  const spots = useQuery({ queryKey: ['spots', 'available'], queryFn: () => api<SpotRow[]>('/spots', { query: { status: 'AVAILABLE' } }) });
  const floors = useQuery({ queryKey: ['floors'], queryFn: () => api<Floor[]>('/floors') });
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/settings') });

  const [tenantId, setTenantId] = useState(sp.get('tenantId') ?? '');
  const [start, setStart] = useState(isoToday());
  const [end, setEnd] = useState(daily ? isoToday() : addYear(isoToday()));
  const [clientForm, setClientForm] = useState<null | 'internal' | 'external'>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [allocs, setAllocs] = useState<Alloc[]>([]);
  const [pickFloor, setPickFloor] = useState('');
  const [notes, setNotes] = useState('');
  const [allowBelow, setAllowBelow] = useState(false);
  const [ejar, setEjar] = useState<UploadedFile | null>(null);
  const [ejarNumber, setEjarNumber] = useState('');
  const [ejarNumberErr, setEjarNumberErr] = useState<string | null>(null);
  const [ejarErr, setEjarErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const ids = sp.get('spots')?.split(',').filter(Boolean) ?? [];
    if (ids.length) setLines(ids.map((id) => ({ spotId: id, kind: 'PAID', price: '' })));
  }, [sp]);
  // annual: one year from the start · daily: keep the end on/after the start (one day by default)
  useEffect(() => setEnd((e) => (daily ? (e < start ? start : e) : addYear(start))), [start, daily]);

  const spotMap = useMemo(() => new Map(spots.data?.map((s) => [s.id, s])), [spots.data]);
  const dailyFloors = useMemo(() => new Set(floors.data?.filter((f) => f.dailyRental).map((f) => f.code)), [floors.data]);
  const floorSpots = spots.data?.filter((s) => s.floor.code === pickFloor) ?? [];
  // annual contracts are for building tenants; external clients only book the 2nd floor by the day
  const tenantOptions = tenants.data?.items.filter((x) => daily || !x.isExternal) ?? [];
  const tenant = tenants.data?.items.find((x) => x.id === tenantId);
  const minSpots = daily ? 1 : tenant?.minSpots ?? settings.data?.minSpotsPerTenant ?? 2;
  const days = bookingDays(start, end);
  const count = lines.length + (daily ? 0 : allocs.reduce((a, x) => a + (x.quantity || 0), 0));
  // included-with-office and free extras are never charged; a daily line = price per day × days
  const unitOf = (l: Line) => (l.kind !== 'PAID' ? 0 : l.price !== '' ? Number(l.price) : daily ? settings.data?.pricing.DAILY ?? 0 : settings.data?.pricing[spotMap.get(l.spotId)?.type ?? 'STANDARD'] ?? 0);
  const priceOf = (l: Line) => unitOf(l) * (daily ? days : 1);
  const allocPrice = (a: Alloc) => (a.kind !== 'PAID' ? 0 : a.price !== '' ? Number(a.price) : settings.data?.pricing.OUTSIDE ?? 0);
  const ejarRequired = !daily && needsEjar([...lines.map((l) => l.kind), ...allocs.filter((a) => a.quantity > 0).map((a) => a.kind)]);
  const total = lines.reduce((a, l) => a + priceOf(l), 0) + (daily ? 0 : allocs.reduce((a, x) => a + allocPrice(x) * (x.quantity || 0), 0));
  const vatPercent = settings.data?.vatPercent ?? 15;
  const vat = Math.round(total * vatPercent) / 100;
  const kinds: SpotKind[] = daily ? ['PAID', 'FREE'] : [...SPOT_KINDS];
  const kindLabel = (k: SpotKind) => (daily ? (k === 'PAID' ? t.daily.paid : t.daily.free) : t.kind[k]);

  const chosenIds = useMemo(() => new Set(lines.map((l) => l.spotId)), [lines]);
  const moneyFmt = useMemo(() => (n: number) => fmtMoney(Math.round(n * 100) / 100, locale), [locale]);
  const toggleSpot = (id: string) => setLines((ls) => (ls.some((l) => l.spotId === id) ? ls.filter((l) => l.spotId !== id) : [...ls, { spotId: id, kind: 'PAID', price: '' }]));

  const submit = async (status: 'ACTIVE' | 'DRAFT') => {
    setErr(null);
    if (!tenantId) return setErr(t.contracts.chooseTenant);
    if (daily && !days) return setErr(t.daily.daysAuto);
    if (status === 'ACTIVE' && ejarRequired && !ejarNumber.trim()) {
      setEjarNumberErr(t.ejar.numberRequired);
      return setErr(t.ejar.numberRequired);
    }
    if (status === 'ACTIVE' && ejarRequired && !ejar) {
      setEjarErr(t.ejar.required);
      return setErr(t.ejar.required);
    }
    setSaving(true);
    try {
      const c = await api<Contract>('/contracts', {
        method: 'POST',
        body: {
          tenantId, startDate: start, endDate: end, status, notes: notes || null, billing: daily ? 'DAILY' : 'ANNUAL',
          allowBelowMinimum: !daily && allowBelow, ejarAttachmentId: ejarRequired ? ejar?.id : undefined, ejarNumber: ejarRequired ? ejarNumber.trim() || null : null,
          spots: lines.map((l) => ({ spotId: l.spotId, kind: l.kind, annualPrice: l.kind !== 'PAID' || l.price === '' ? undefined : Number(l.price) })),
          allocations: (daily ? [] : allocs)
            .filter((a) => a.quantity > 0)
            .map((a) => ({ floorCode: a.floorCode, quantity: a.quantity, kind: a.kind, annualPrice: a.kind !== 'PAID' || a.price === '' ? undefined : Number(a.price) })),
        },
      });
      toast.success(`${t.contracts.created}: ${c.number}`);
      ['contracts', 'dashboard', 'floor', 'floors', 'spots', 'tenants'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      router.push(`/contracts/${c.id}`);
    } catch (e) {
      if (isApprovalPending(e)) {
        router.push('/approvals?box=mine');
        return;
      }
      if (e instanceof ApiError && e.code === 'SPOT_UNAVAILABLE') {
        setErr(`${e.message}: ${(e.details as { spot: string; tenant: string }[]).map((d) => `${d.spot} (${d.tenant})`).join(', ')}`);
      } else setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const byFloorCount = useMemo(() => {
    const m = new Map<string, number>();
    spots.data?.forEach((s) => m.set(s.floor.code, (m.get(s.floor.code) ?? 0) + 1));
    return m;
  }, [spots.data]);
  // daily: only the visitor floor (2F) · annual: every floor except it
  const pickable = floors.data?.filter((f) => byFloorCount.get(f.code) && Boolean(f.dailyRental) === daily) ?? [];
  useEffect(() => {
    if (daily && !pickFloor && pickable[0]) setPickFloor(pickable[0].code);
  }, [daily, pickFloor, pickable]);
  // spots chosen on the map of the other contract type do not belong here
  useEffect(() => {
    if (!floors.data || !spots.data) return;
    setLines((ls) => ls.filter((l) => {
      const code = spotMap.get(l.spotId)?.floor.code;
      return !code || dailyFloors.has(code) === daily;
    }));
  }, [floors.data, spots.data, spotMap, dailyFloors, daily]);

  if (loaded && !perm('contracts.create'))
    return (
      <EmptyState
        icon={<Lock className="size-6" aria-hidden />}
        title={t.common.noPermission}
        hint={t.common.noPermissionHint}
        action={
          <Link href="/contracts">
            <Button variant="outline">{t.contracts.title}</Button>
          </Link>
        }
      />
    );

  return (
    <>
      <PageHeader
        back={
          <Link href="/contracts" className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
            <ArrowLeft className="size-3.5 rtl:rotate-180" />
            {t.contracts.title}
          </Link>
        }
        title={daily ? t.daily.title : t.contracts.new}
        subtitle={daily ? t.daily.subtitle : t.contracts.minimumNote}
      />
      <Steps label={daily ? t.daily.title : t.contracts.new} done={[Boolean(tenantId), lines.length + allocs.length > 0]} />
      <TenantFormModal
        open={clientForm !== null}
        external={clientForm === 'external'}
        onClose={() => setClientForm(null)}
        onCreated={(id) => {
          qc.invalidateQueries({ queryKey: ['tenants'] });
          setTenantId(id);
        }}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <Card className="p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {perm('tenants.create') && (
                <div className="flex flex-wrap gap-2 sm:col-span-3">
                  <Button type="button" size="sm" variant="outline" onClick={() => setClientForm('internal')} title={t.client.internalHint}>
                    <Building2 className="size-3.5" aria-hidden />
                    <Plus className="-ms-1 size-3" aria-hidden />
                    {t.client.addInternal}
                  </Button>
                  {daily && (
                    <Button type="button" size="sm" variant="outline" onClick={() => setClientForm('external')} title={t.client.externalHint}>
                      <UserPlus className="size-3.5" aria-hidden />
                      {t.client.addExternal}
                    </Button>
                  )}
                </div>
              )}
              <Field label={`${t.contracts.tenant} *`} className="sm:col-span-3">
                <Select value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
                  <option value="">{t.contracts.chooseTenant}</option>
                  {tenantOptions.map((x) => (
                    <option key={x.id} value={x.id}>
                      {tenantName(x, locale)}
                      {x.code ? ` (${x.code})` : ''}
                      {x.isExternal ? ` — ${t.client.external}` : ''}
                    </option>
                  ))}
                </Select>
              </Field>
              {ejarRequired && (
                <Field label={`${t.ejar.number} *`} error={ejarNumberErr} className="sm:col-span-3">
                  <Input
                    dir="ltr"
                    inputMode="numeric"
                    value={ejarNumber}
                    maxLength={40}
                    placeholder={t.ejar.numberPh}
                    aria-invalid={Boolean(ejarNumberErr)}
                    onChange={(e) => {
                      setEjarNumber(e.target.value);
                      setEjarNumberErr(null);
                    }}
                  />
                </Field>
              )}
              <Field label={t.contracts.start}>
                <DateInput value={start} onChange={(e) => setStart(e.target.value)} />
              </Field>
              <Field label={t.contracts.end}>
                <DateInput value={end} min={daily ? start : undefined} onChange={(e) => setEnd(e.target.value)} />
              </Field>
              <Field label={t.daily.days} hint={t.daily.daysAuto}>
                <div className="font-sign flex h-10 items-center gap-2 rounded-input bg-sunken px-3 text-[15px] font-bold" aria-live="polite">
                  <CalendarDays className="size-4 text-muted" aria-hidden />
                  {days ? fmtNumber(days, locale) : '—'}
                  <span className="font-sans text-[12px] font-semibold text-muted">{days === 1 ? t.common.day : t.common.days}</span>
                </div>
              </Field>
            </div>
          </Card>

          <Card>
            <CardHeader title={t.contracts.addSpots} subtitle={t.contracts.pickOnPlan} />
            <div className="px-5 pb-5">
              <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label={t.floors.levels}>
                {pickable.map((f) => (
                    <button
                      key={f.code}
                      type="button"
                      role="tab"
                      aria-selected={pickFloor === f.code}
                      data-level={f.code}
                      onClick={() => setPickFloor(f.code)}
                      className={cn(
                        'font-sign flex h-9 items-center gap-2 rounded-[6px] px-3 text-[14px] font-bold transition-[background-color,box-shadow] duration-[180ms]',
                        pickFloor === f.code ? 'bg-[var(--lv)] text-white shadow-e1' : 'bg-sunken text-fg hover:bg-border',
                      )}
                    >
                      {/* outdoor areas show their name ("External parking") instead of the internal code */}
                      {f.kind === 'OUTDOOR' ? <span className="font-sans text-[13px]">{floorName(f, locale)}</span> : f.code}
                      <span className={cn('text-[12px]', pickFloor === f.code ? 'text-white/80' : 'text-muted')}>{byFloorCount.get(f.code)}</span>
                    </button>
                ))}
              </div>
              {pickFloor && (
                <>
                  <PlanPicker code={pickFloor} chosen={chosenIds} onToggle={toggleSpot} />
                  <details className="mt-3">
                    <summary className="cursor-pointer text-[13px] font-bold text-accent">{t.contracts.pickByNumber}</summary>
                    <div className="mt-3 flex max-h-56 flex-wrap gap-1.5 overflow-y-auto">
                      {floorSpots.map((s) => {
                        const on = lines.some((l) => l.spotId === s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => toggleSpot(s.id)}
                            className={cn(
                              'font-sign h-9 min-w-10 rounded-t-[8px] rounded-b-[3px] px-2 text-[14px] font-bold transition-[background-color,transform] duration-[180ms] active:scale-95',
                              on ? 'bg-highlight text-highlight-ink' : 'bg-success-soft text-success hover:-translate-y-0.5',
                            )}
                          >
                            {s.label}
                          </button>
                        );
                      })}
                    </div>
                  </details>
                </>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title={`${t.contracts.spots} (${lines.length})`} />
            {!lines.length ? (
              <p className="px-5 pb-5 text-sm text-muted">{t.contracts.noSpots}</p>
            ) : (
              <div className="divide-y divide-border">
                {lines.map((l, i) => {
                  const s = spotMap.get(l.spotId);
                  return (
                    <div key={l.spotId} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                      <Badge tone="teal" className="text-sm">
                        {s ? `${s.floor.code} · ${s.label}` : l.spotId.slice(-6)}
                      </Badge>
                      <span className="text-xs text-muted">{s ? t.spotType[s.type] : ''}</span>
                      <div className="flex-1" />
                      <Select value={l.kind} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, kind: e.target.value as SpotKind } : x)))} className="h-9 w-44">
                        {kinds.map((k) => (
                          <option key={k} value={k}>
                            {kindLabel(k)}
                          </option>
                        ))}
                      </Select>
                      {finance && (
                        <Input
                          type="number"
                          min={0}
                          disabled={l.kind !== 'PAID'}
                          placeholder={String(unitOf({ ...l, price: '' }))}
                          value={l.kind !== 'PAID' ? '' : l.price}
                          onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))}
                          className="h-9 w-32"
                          title={daily ? t.daily.rate : t.contracts.price}
                          aria-label={daily ? t.daily.rate : t.contracts.price}
                        />
                      )}
                      <Button variant="ghost" size="icon" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                        <X className="size-4" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {!daily && (
          <Card>
            <CardHeader
              title={t.contracts.allocations}
              action={
                <Button size="sm" variant="outline" onClick={() => setAllocs((a) => [...a, { floorCode: 'YARD', quantity: 1, kind: 'PAID', price: '' }])}>
                  <Plus className="size-3.5" />
                  {t.common.add}
                </Button>
              }
            />
            <div className="space-y-2 px-5 pb-5">
              {allocs.map((a, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <Select value={a.floorCode} onChange={(e) => setAllocs((x) => x.map((y, j) => (j === i ? { ...y, floorCode: e.target.value } : y)))} className="h-9 w-48">
                    {floors.data?.map((f) => (
                      <option key={f.code} value={f.code}>
                        {floorName(f, locale)}
                      </option>
                    ))}
                  </Select>
                  <Input type="number" min={1} value={a.quantity} onChange={(e) => setAllocs((x) => x.map((y, j) => (j === i ? { ...y, quantity: Number(e.target.value) } : y)))} className="h-9 w-24" title={t.contracts.quantity} />
                  <Select value={a.kind} onChange={(e) => setAllocs((x) => x.map((y, j) => (j === i ? { ...y, kind: e.target.value as SpotKind } : y)))} className="h-9 w-44">
                    {SPOT_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {t.kind[k]}
                      </option>
                    ))}
                  </Select>
                  {finance && (
                    <Input
                      type="number"
                      min={0}
                      disabled={a.kind !== 'PAID'}
                      placeholder={String(allocPrice({ ...a, price: '' }))}
                      value={a.kind !== 'PAID' ? '' : a.price}
                      onChange={(e) => setAllocs((x) => x.map((y, j) => (j === i ? { ...y, price: e.target.value } : y)))}
                      className="h-9 w-32"
                      title={t.contracts.price}
                    />
                  )}
                  <Button variant="ghost" size="icon" onClick={() => setAllocs((x) => x.filter((_, j) => j !== i))}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
            </div>
          </Card>
          )}

          <Card className="p-5">
            <Field label={t.common.notes}>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </Card>
        </div>

        <div className="lg:sticky lg:top-20 lg:self-start">
          <Card className="p-5">
            <p className="text-sm font-semibold">{t.contracts.summary}</p>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">{t.contracts.tenant}</dt>
                <dd className="max-w-44 truncate text-end">{tenant ? tenantName(tenant, locale) : '—'}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">{t.contracts.totalSpots}</dt>
                <dd className={count < minSpots ? 'font-semibold text-amber-600' : 'font-semibold'}>
                  {daily ? fmtNumber(count, locale) : `${fmtNumber(count, locale)} / min ${minSpots}`}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">
                  {t.contracts.period} <span className="text-[12px]">({fmtNumber(days, locale)} {days === 1 ? t.common.day : t.common.days})</span>
                </dt>
                <dd className="text-end" dir="ltr">
                  {start} – {end}
                </dd>
              </div>
              <div className="flex justify-between border-t border-border pt-2">
                <dt className="text-muted">{t.vat.value}</dt>
                <dd className="font-sign font-bold" title={finance ? undefined : t.money.hiddenHint}>
                  {finance ? moneyFmt(total) : MONEY_HIDDEN}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">{t.vat.vat.replace('{p}', String(vatPercent))}</dt>
                <dd className="font-sign font-bold">{finance ? moneyFmt(vat) : MONEY_HIDDEN}</dd>
              </div>
              <div className="flex items-end justify-between border-t border-border pt-2">
                <dt className="font-semibold">{t.vat.total}</dt>
                <dd className="font-sign text-[1.5rem] leading-none font-bold" title={finance ? undefined : t.money.hiddenHint}>
                  {finance ? <Counter value={total + vat} format={moneyFmt} /> : MONEY_HIDDEN}
                </dd>
              </div>
            </dl>
            {!daily && count < minSpots && can('ADMIN', 'OWNER') && (
              <div className="mt-3">
                <Checkbox label={t.contracts.allowBelow} checked={allowBelow} onChange={setAllowBelow} />
              </div>
            )}
            {ejarRequired && (
              <EjarUpload
                className="mt-4"
                required
                value={ejar}
                error={ejarErr}
                onChange={(f) => {
                  setEjar(f);
                  setEjarErr(null);
                  setErr(null);
                }}
              />
            )}
            {err && <p className="mt-3 rounded-xl bg-red-500/10 p-2.5 text-xs text-red-600 dark:text-red-300">{err}</p>}
            <Button className="mt-4 w-full" loading={saving} disabled={!tenantId || !count} onClick={() => submit('ACTIVE')}>
              {t.common.create}
            </Button>
            <Button className="mt-2 w-full" variant="ghost" disabled={saving || !tenantId || !count} onClick={() => submit('DRAFT')}>
              {t.contracts.draft}
            </Button>
          </Card>
        </div>
      </div>
    </>
  );
}

export default function NewContractPage() {
  return (
    <Suspense>
      <NewContractForm />
    </Suspense>
  );
}
