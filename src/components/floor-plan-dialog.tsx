'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { FileImage, Layers } from 'lucide-react';
import { api, ApiError, isApprovalPending } from '@/lib/api';
import { fmtNumber } from '@/lib/format';
import type { Floor } from '@/lib/types';
import { Button, Checkbox, Field, Input, Modal, Select } from './ui';
import { useI18n } from './providers';

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
const MAX = 4 * 1024 * 1024;

/** Reads the drawing size: SVG from its viewBox / width-height, images from their pixels. */
async function imageSize(file: File): Promise<{ width: number; height: number }> {
  if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
    const text = await file.text();
    const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
    if (vb) return { width: Math.round(Number(vb[1])), height: Math.round(Number(vb[2])) };
    const w = /<svg[^>]*\swidth\s*=\s*["']([\d.]+)/i.exec(text);
    const h = /<svg[^>]*\sheight\s*=\s*["']([\d.]+)/i.exec(text);
    if (w && h) return { width: Math.round(Number(w[1])), height: Math.round(Number(h[1])) };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Add a new floor / garage with its plan, or replace an existing floor's plan.
 * After saving, the floor opens in layout-edit mode to place the spots.
 */
export function FloorPlanDialog({ open, onClose, floor }: { open: boolean; onClose: () => void; floor?: Floor | null }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const creating = !floor;
  const [v, setV] = useState({ code: '', nameAr: '', nameEn: '', position: 'BASEMENT', capacity: '' });
  const [file, setFile] = useState<File | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [keepSpots, setKeepSpots] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setV({ code: '', nameAr: '', nameEn: '', position: 'BASEMENT', capacity: '' });
    setFile(null);
    setSize(null);
    setKeepSpots(false);
    setErr(null);
  }, [open]);
  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pick = async (f: File | undefined) => {
    setErr(null);
    if (!f) return;
    const type = f.type || (f.name.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : '');
    if (!TYPES.includes(type)) return setErr(t.planEditor.badFile);
    if (f.size > MAX) return setErr(t.planEditor.tooLarge);
    try {
      setSize(await imageSize(f));
      setFile(f);
    } catch {
      setErr(t.planEditor.badFile);
    }
  };

  const submit = async () => {
    setErr(null);
    if (creating && (!v.code.trim() || v.nameAr.trim().length < 2 || v.nameEn.trim().length < 2)) return setErr(t.common.required);
    if (!creating && !file) return setErr(t.planEditor.badFile);
    setBusy(true);
    try {
      let code = floor?.code ?? v.code.trim().toUpperCase();
      if (creating) {
        const f = await api<Floor>('/floors', {
          method: 'POST',
          body: { code, nameAr: v.nameAr.trim(), nameEn: v.nameEn.trim(), position: v.position, officialCapacity: v.capacity === '' ? null : Number(v.capacity) },
        });
        code = f.code;
      }
      if (file && size) {
        const fd = new FormData();
        fd.append('file', file);
        await api(`/floors/${code}/plan`, { method: 'PUT', body: fd, query: { width: size.width, height: size.height, keepSpots: keepSpots ? 'true' : 'false' } });
      }
      toast.success(t.planEditor.saved);
      ['floors', 'floor', 'plan', 'dashboard'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      onClose();
      router.push(`/floors/${code}?edit=1`);
    } catch (e) {
      if (isApprovalPending(e)) return onClose();
      setErr(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const name = floor ? (locale === 'ar' ? floor.nameAr : floor.nameEn) : '';
  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <Layers className="size-4 text-accent" aria-hidden />
          {creating ? t.planEditor.newFloorTitle : t.planEditor.replaceTitle.replace('{name}', name)}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t.common.cancel}
          </Button>
          <Button onClick={submit} loading={busy}>
            {creating ? t.planEditor.create : t.planEditor.upload}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {creating && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={`${t.planEditor.nameAr} *`}>
              <Input value={v.nameAr} onChange={(e) => setV({ ...v, nameAr: e.target.value })} placeholder="البدروم الثالث" />
            </Field>
            <Field label={`${t.planEditor.nameEn} *`}>
              <Input dir="ltr" value={v.nameEn} onChange={(e) => setV({ ...v, nameEn: e.target.value })} placeholder="Basement 3" />
            </Field>
            <Field label={`${t.planEditor.code} *`} hint={t.planEditor.codeHint}>
              <Input dir="ltr" value={v.code} maxLength={6} onChange={(e) => setV({ ...v, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} placeholder="B3" />
            </Field>
            <Field label={t.planEditor.position}>
              <Select value={v.position} onChange={(e) => setV({ ...v, position: e.target.value })}>
                {(['BASEMENT', 'UPPER', 'OUTDOOR'] as const).map((p) => (
                  <option key={p} value={p}>
                    {t.planEditor[p]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t.planEditor.capacity}>
              <Input type="number" min={0} value={v.capacity} onChange={(e) => setV({ ...v, capacity: e.target.value })} />
            </Field>
          </div>
        )}

        <div className="rounded-input border border-dashed border-border-strong p-3">
          <p className="text-[13px] font-bold">
            {t.planEditor.file}
            {!creating && <span className="text-danger"> *</span>}
          </p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{t.planEditor.fileHint}</p>
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,.svg" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} aria-label={t.planEditor.file} />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Button size="sm" variant="outline" onClick={() => input.current?.click()}>
              <FileImage className="size-3.5" aria-hidden />
              {t.planEditor.choose}
            </Button>
            {file && (
              <span className="min-w-0 text-[12px] text-muted">
                <span className="font-semibold text-fg" dir="ltr">
                  {file.name}
                </span>
                {size && (
                  <>
                    {' '}
                    · {t.planEditor.size}: <span className="font-sign">{fmtNumber(size.width, locale)}×{fmtNumber(size.height, locale)}</span>
                  </>
                )}
              </span>
            )}
          </div>
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="" className="mt-3 max-h-56 w-full rounded-[6px] bg-white object-contain p-2 ring-1 ring-border" />
          )}
        </div>

        {!creating && file && (
          <div className="rounded-input bg-sunken/60 px-3 py-2.5">
            <Checkbox label={<span className="text-[13px]">{t.planEditor.keepSpots}</span>} checked={keepSpots} onChange={setKeepSpots} />
            {!keepSpots && <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{t.planEditor.resetNote}</p>}
          </div>
        )}
        {err && <p className="rounded-input bg-danger-soft px-3 py-2 text-[13px] font-semibold text-danger">{err}</p>}
      </div>
    </Modal>
  );
}
