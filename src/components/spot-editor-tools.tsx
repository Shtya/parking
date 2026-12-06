'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Hash, ListPlus, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, isApprovalPending } from '@/lib/api';
import type { MapSpot } from '@/lib/types';
import { Button, Input } from './ui';
import { useI18n } from './providers';

/**
 * Layout-editor tools next to rotate / remove / save:
 *  • change the selected spot's number   • delete it (only if never used in a contract)
 *  • add one spot (then click the plan)  • add a numbered range (placed one by one afterwards)
 */
export function SpotEditorTools({ floorCode, selected, onChanged, onCreated }: { floorCode: string; selected: MapSpot | null; onChanged: () => void; onCreated: (id: string) => void }) {
  const { t } = useI18n();
  const [label, setLabel] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [range, setRange] = useState({ from: '', to: '', prefix: '' });
  const [panel, setPanel] = useState<'none' | 'add' | 'range'>('none');
  const [busy, setBusy] = useState(false);
  useEffect(() => setLabel(selected?.label ?? ''), [selected?.id, selected?.label]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      if (!isApprovalPending(e)) toast.error(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const rename = () =>
    run(async () => {
      if (!selected || !label.trim() || label.trim() === selected.label) return;
      await api(`/spots/${selected.id}`, { method: 'PATCH', body: { label: label.trim() } });
      toast.success(t.planEditor.renamed);
      onChanged();
    });
  const remove = () =>
    run(async () => {
      if (!selected || !confirm(t.planEditor.deleteConfirm.replace('{n}', selected.label))) return;
      await api(`/spots/${selected.id}`, { method: 'DELETE' });
      toast.success(t.planEditor.deleted);
      onChanged();
    });
  const add = () =>
    run(async () => {
      if (!newLabel.trim()) return;
      const s = await api<{ id: string }>('/spots', { method: 'POST', body: { floorCode, label: newLabel.trim() } });
      toast.success(t.planEditor.added);
      setNewLabel('');
      setPanel('none');
      onChanged();
      onCreated(s.id);
    });
  const addRange = () =>
    run(async () => {
      const from = Number(range.from), to = Number(range.to);
      if (!Number.isInteger(from) || !Number.isInteger(to) || to < from) return;
      const r = await api<{ created: number }>('/spots/range', { method: 'POST', body: { floorCode, from, to, prefix: range.prefix.trim() } });
      toast.success(t.planEditor.rangeDone.replace('{n}', String(r.created)));
      setRange({ from: '', to: '', prefix: '' });
      setPanel('none');
      onChanged();
    });

  return (
    <div className="flex w-full flex-wrap items-center gap-2 border-t border-highlight/40 pt-2">
      {selected && (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            rename();
          }}
        >
          <Input icon={<Hash />} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={10} aria-label={t.planEditor.number} className="h-8 w-28 text-[13px]" dir="ltr" />
          <Button size="sm" variant="outline" type="submit" disabled={busy || !label.trim() || label.trim() === selected.label}>
            {t.planEditor.rename}
          </Button>
          <Button size="sm" variant="ghost" className="text-danger" onClick={remove} disabled={busy}>
            <Trash2 className="size-3.5" aria-hidden />
            {t.planEditor.deleteSpot}
          </Button>
        </form>
      )}
      <div className="flex-1" />
      <Button size="sm" variant={panel === 'add' ? 'primary' : 'outline'} onClick={() => setPanel(panel === 'add' ? 'none' : 'add')}>
        <Plus className="size-3.5" aria-hidden />
        {t.planEditor.addSpot}
      </Button>
      <Button size="sm" variant={panel === 'range' ? 'primary' : 'outline'} onClick={() => setPanel(panel === 'range' ? 'none' : 'range')}>
        <ListPlus className="size-3.5" aria-hidden />
        {t.planEditor.addRange}
      </Button>
      {panel === 'add' && (
        <form
          className="flex w-full flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} maxLength={10} placeholder={t.planEditor.number} aria-label={t.planEditor.number} className="h-8 w-32 text-[13px]" dir="ltr" autoFocus />
          <Button size="sm" type="submit" disabled={busy || !newLabel.trim()}>
            {t.common.add}
          </Button>
          <span className="text-[12px] text-muted">{t.planEditor.addSpotHint}</span>
        </form>
      )}
      {panel === 'range' && (
        <form
          className="flex w-full flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            addRange();
          }}
        >
          <Input type="number" min={0} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} placeholder={t.planEditor.from} aria-label={t.planEditor.from} className="h-8 w-24 text-[13px]" autoFocus />
          <Input type="number" min={0} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} placeholder={t.planEditor.to} aria-label={t.planEditor.to} className="h-8 w-24 text-[13px]" />
          <Input value={range.prefix} onChange={(e) => setRange({ ...range, prefix: e.target.value })} maxLength={4} placeholder={t.planEditor.prefix} aria-label={t.planEditor.prefix} className="h-8 w-36 text-[13px]" dir="ltr" />
          <Button size="sm" type="submit" disabled={busy || range.from === '' || range.to === ''}>
            {t.common.add}
          </Button>
        </form>
      )}
    </div>
  );
}
