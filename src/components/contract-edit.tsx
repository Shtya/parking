'use client';

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { api, ApiError, isApprovalPending } from '@/lib/api';
import { floorName } from '@/lib/format';
import { SPOT_KINDS, type Contract, type Floor, type SpotKind } from '@/lib/types';
import { Badge, Button, DateInput, Field, Input, Modal, Select, Textarea } from './ui';
import { useI18n, usePerm } from './providers';
import { EjarUpload, needsEjar, type UploadedFile } from './ejar-upload';

interface SpotRowEdit {
  spotId: string;
  label: string;
  floor: string;
  kind: SpotKind;
  price: string;
}
interface AllocEdit {
  floorCode: string;
  quantity: number;
  kind: SpotKind;
  price: string;
}

/** Edit an active / draft contract: dates, rent type & price per spot, unnumbered quantities, notes, Ejar copy. */
export function ContractEditModal({ open, onClose, contract: c, floors }: { open: boolean; onClose: () => void; contract: Contract; floors: Floor[] }) {
  const { t, locale } = useI18n();
  const { perm } = usePerm();
  const finance = perm('finance.view');
  const qc = useQueryClient();
  // daily (2F) bookings: the stored line price covers every day — edit it as a price per day
  const daily = c.billing === 'DAILY';
  const oldDays = Math.max(1, Math.round((Date.parse(c.endDate) - Date.parse(c.startDate)) / 86_400_000) + 1);
  const perDay = (v: string | null) => (v === null || v === '' ? '' : String(Math.round((Number(v) / oldDays) * 100) / 100));
  const kindOptions: SpotKind[] = daily ? ['PAID', 'FREE'] : [...SPOT_KINDS];
  const kindLabel = (k: SpotKind) => (daily ? (k === 'PAID' ? t.daily.paid : t.daily.free) : t.kind[k]);
  const init = () => ({
    start: c.startDate.slice(0, 10),
    end: c.endDate.slice(0, 10),
    notes: c.notes ?? '',
    ejarNumber: c.ejarNumber ?? '',
    spots: (c.spots ?? []).map<SpotRowEdit>((s) => ({ spotId: s.spot.id, label: s.spot.label, floor: s.spot.floor.code, kind: s.kind, price: daily ? perDay(s.annualPrice) : (s.annualPrice ?? '') })),
    allocs: (c.allocations ?? []).map<AllocEdit>((a) => ({ floorCode: a.floor.code, quantity: a.quantity, kind: a.kind, price: a.annualPrice === null ? '' : String(Number(a.annualPrice)) })),
  });
  const [v, setV] = useState(init);
  const [linesDirty, setLinesDirty] = useState(false);
  const [ejar, setEjar] = useState<UploadedFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setV(init());
      setLinesDirty(false);
      setEjar(null);
      setErr(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, c.id]);

  const hasEjar = Boolean(c.attachments?.some((a) => a.kind === 'EJAR'));
  const kinds = [...v.spots.map((s) => s.kind), ...v.allocs.filter((a) => a.quantity > 0).map((a) => a.kind)];
  const ejarRequired = !daily && c.status === 'ACTIVE' && linesDirty && !hasEjar && needsEjar(kinds);
  const lines = (fn: (x: typeof v) => typeof v) => {
    setV(fn);
    setLinesDirty(true);
  };

  const save = async () => {
    setErr(null);
    if (ejarRequired && !ejar) return setErr(t.ejar.required);
    setBusy(true);
    try {
      if (!daily && c.status === 'ACTIVE' && needsEjar(kinds) && !v.ejarNumber.trim()) {
        setBusy(false);
        return setErr(t.ejar.numberRequired);
      }
      const body: Record<string, unknown> = { startDate: v.start, endDate: v.end, notes: v.notes || null, ...(daily ? {} : { ejarNumber: v.ejarNumber.trim() || null }) };
      if (linesDirty) {
        body.spots = v.spots.map((s) => ({ spotId: s.spotId, kind: s.kind, annualPrice: s.kind !== 'PAID' || s.price === '' || !finance ? undefined : Number(s.price) }));
        body.allocations = v.allocs
          .filter((a) => a.quantity > 0)
          .map((a) => ({ floorCode: a.floorCode, quantity: a.quantity, kind: a.kind, annualPrice: a.kind !== 'PAID' || a.price === '' || !finance ? undefined : Number(a.price) }));
      }
      if (ejar) body.ejarAttachmentId = ejar.id;
      await api(`/contracts/${c.id}`, { method: 'PATCH', body });
      toast.success(t.common.saved);
      ['contract', 'contracts', 'dashboard', 'floor', 'floors', 'tenant'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      onClose();
    } catch (e) {
      if (isApprovalPending(e)) return onClose();
      setErr(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <Pencil className="size-4 text-accent" aria-hidden />
          {t.common.edit} · <span className="font-sign">{c.number}</span>
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t.common.cancel}
          </Button>
          <Button onClick={save} loading={busy}>
            {t.common.save}
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t.contracts.start}>
            <DateInput value={v.start} onChange={(e) => setV({ ...v, start: e.target.value })} />
          </Field>
          <Field label={t.contracts.end}>
            <DateInput value={v.end} onChange={(e) => setV({ ...v, end: e.target.value })} />
          </Field>
        </div>

        {!!v.spots.length && (
          <section>
            <h3 className="mb-2 text-[13px] font-bold text-muted">
              {t.contracts.spots} ({v.spots.length})
            </h3>
            <div className="divide-y divide-border/70 rounded-input ring-1 ring-border/70">
              {v.spots.map((s, i) => (
                <div key={s.spotId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <Badge tone="teal" className="font-sign">
                    {s.floor} · {s.label}
                  </Badge>
                  <div className="flex-1" />
                  <Select value={s.kind} onChange={(e) => lines((x) => ({ ...x, spots: x.spots.map((y, j) => (j === i ? { ...y, kind: e.target.value as SpotKind } : y)) }))} className="h-9 w-44 text-[13px]">
                    {kindOptions.map((k) => (
                      <option key={k} value={k}>
                        {kindLabel(k)}
                      </option>
                    ))}
                  </Select>
                  {finance && (
                    <Input
                      type="number"
                      min={0}
                      disabled={s.kind !== 'PAID'}
                      value={s.kind !== 'PAID' ? '' : s.price}
                      onChange={(e) => lines((x) => ({ ...x, spots: x.spots.map((y, j) => (j === i ? { ...y, price: e.target.value } : y)) }))}
                      className="h-9 w-28 text-[13px]"
                      title={daily ? t.daily.rate : t.contracts.price}
                      aria-label={daily ? t.daily.rate : t.contracts.price}
                    />
                  )}
                  <Button size="icon" variant="ghost" onClick={() => lines((x) => ({ ...x, spots: x.spots.filter((_, j) => j !== i) }))} aria-label={t.common.delete}>
                    <X className="size-4" />
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}

        {!daily && (
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-[13px] font-bold text-muted">{t.contracts.allocations}</h3>
            <Button size="sm" variant="outline" onClick={() => lines((x) => ({ ...x, allocs: [...x.allocs, { floorCode: 'YARD', quantity: 1, kind: 'PAID', price: '' }] }))}>
              <Plus className="size-3.5" />
              {t.common.add}
            </Button>
          </div>
          <div className="space-y-2">
            {v.allocs.map((a, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Select value={a.floorCode} onChange={(e) => lines((x) => ({ ...x, allocs: x.allocs.map((y, j) => (j === i ? { ...y, floorCode: e.target.value } : y)) }))} className="h-9 w-44 text-[13px]">
                  {floors.map((f) => (
                    <option key={f.code} value={f.code}>
                      {floorName(f, locale)}
                    </option>
                  ))}
                </Select>
                <Input type="number" min={1} value={a.quantity} onChange={(e) => lines((x) => ({ ...x, allocs: x.allocs.map((y, j) => (j === i ? { ...y, quantity: Number(e.target.value) } : y)) }))} className="h-9 w-20 text-[13px]" aria-label={t.contracts.quantity} />
                <Select value={a.kind} onChange={(e) => lines((x) => ({ ...x, allocs: x.allocs.map((y, j) => (j === i ? { ...y, kind: e.target.value as SpotKind } : y)) }))} className="h-9 w-44 text-[13px]">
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
                    value={a.kind !== 'PAID' ? '' : a.price}
                    onChange={(e) => lines((x) => ({ ...x, allocs: x.allocs.map((y, j) => (j === i ? { ...y, price: e.target.value } : y)) }))}
                    className="h-9 w-28 text-[13px]"
                    aria-label={t.contracts.price}
                  />
                )}
                <Button size="icon" variant="ghost" onClick={() => lines((x) => ({ ...x, allocs: x.allocs.filter((_, j) => j !== i) }))} aria-label={t.common.delete}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        </section>
        )}

        {!daily && (
          <Field label={needsEjar(kinds) ? `${t.ejar.number} *` : t.ejar.number}>
            <Input dir="ltr" inputMode="numeric" maxLength={40} placeholder={t.ejar.numberPh} value={v.ejarNumber} onChange={(e) => setV({ ...v, ejarNumber: e.target.value })} />
          </Field>
        )}
        <Field label={t.common.notes}>
          <Textarea value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
        </Field>

        {!daily && (ejarRequired || perm('contracts.update')) && <EjarUpload value={ejar} onChange={setEjar} required={ejarRequired} />}
        {err && <p className="rounded-input bg-danger-soft px-3 py-2 text-[13px] font-semibold text-danger">{err}</p>}
      </div>
    </Modal>
  );
}
