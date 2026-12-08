'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BookOpen, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { api, isApprovalPending } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import type { Channel, Department, Role, Settings, SpotType, User } from '@/lib/types';
import { Badge, Button, Card, CardHeader, Checkbox, Field, Input, Modal, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { useCan, usePerm, useI18n, useMe } from '@/components/providers';
import { PermissionsModal } from '@/components/permissions-editor';
import { PasswordChecklist, isStrongPassword } from '@/components/password-rules';

interface Rule {
  id: string;
  daysBefore: number;
  channels: Channel[];
  notifyOwner: boolean;
  notifyTenant: boolean;
  isActive: boolean;
}
const CHANNELS: Channel[] = ['IN_APP', 'EMAIL', 'WHATSAPP', 'SMS'];
const TYPES: SpotType[] = ['STANDARD', 'VIP', 'OUTSIDE'];
const ROLES: Role[] = ['ADMIN', 'OWNER', 'STAFF'];
const DEPARTMENTS: Department[] = ['LEASING', 'FINANCE', 'MANAGEMENT', 'SECURITY'];
/** role a department template creates (matches the server templates) */
const DEPT_ROLE: Record<Department, Role> = { LEASING: 'STAFF', FINANCE: 'STAFF', MANAGEMENT: 'OWNER', SECURITY: 'STAFF' };

function GeneralSettings() {
  const { t } = useI18n();
  const { perm } = usePerm();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/settings') });
  const [v, setV] = useState<Settings | null>(null);
  const [emails, setEmails] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (data) {
      setV(data);
      setEmails(data.ownerEmails.join(', '));
    }
  }, [data]);
  if (!v) return null;
  const editable = perm('settings.update');
  const save = async () => {
    setSaving(true);
    try {
      await api('/settings', { method: 'PATCH', body: { ...v, ownerEmails: emails.split(',').map((e) => e.trim()).filter(Boolean) } });
      toast.success(t.common.saved);
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card>
      <CardHeader
        title={t.settings.general}
        action={
          editable && (
            <Button size="sm" loading={saving} onClick={save}>
              {t.common.save}
            </Button>
          )
        }
      />
      <fieldset disabled={!editable} className="grid grid-cols-1 gap-4 px-5 pb-5 sm:grid-cols-2">
        <Field label={`${t.settings.building} (AR)`}>
          <Input value={v.buildingName.ar} onChange={(e) => setV({ ...v, buildingName: { ...v.buildingName, ar: e.target.value } })} />
        </Field>
        <Field label={`${t.settings.building} (EN)`}>
          <Input dir="ltr" value={v.buildingName.en} onChange={(e) => setV({ ...v, buildingName: { ...v.buildingName, en: e.target.value } })} />
        </Field>
        <Field label={t.settings.threshold}>
          <Input type="number" min={1} max={365} value={v.expiringThresholdDays} onChange={(e) => setV({ ...v, expiringThresholdDays: Number(e.target.value) })} />
        </Field>
        <Field label={t.settings.minSpots}>
          <Input type="number" min={1} value={v.minSpotsPerTenant} onChange={(e) => setV({ ...v, minSpotsPerTenant: Number(e.target.value) })} />
        </Field>
        <Field label={t.settings.prefix}>
          <Input dir="ltr" value={v.contractNumberPrefix} onChange={(e) => setV({ ...v, contractNumberPrefix: e.target.value })} />
        </Field>
        <Field label={t.settings.ownerEmails}>
          <Input dir="ltr" value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="owner@company.com" />
        </Field>
        <div className="sm:col-span-2">
          <p className="mb-2 text-xs font-medium text-muted">
            {t.settings.pricing} ({v.currency})
          </p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {TYPES.map((k) => (
              <Field key={k} label={t.spotType[k]}>
                <Input type="number" min={0} value={v.pricing[k]} onChange={(e) => setV({ ...v, pricing: { ...v.pricing, [k]: Number(e.target.value) } })} />
              </Field>
            ))}
            <Field label={t.daily.pricing}>
              <Input type="number" min={0} value={v.pricing.DAILY ?? 200} onChange={(e) => setV({ ...v, pricing: { ...v.pricing, DAILY: Number(e.target.value) } })} />
            </Field>
          </div>
        </div>
        <Field label={t.vat.percent}>
          <Input type="number" min={0} max={100} step="0.5" value={v.vatPercent ?? 15} onChange={(e) => setV({ ...v, vatPercent: Number(e.target.value) })} />
        </Field>
      </fieldset>
    </Card>
  );
}

function Rules() {
  const { t } = useI18n();
  const { perm } = usePerm();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['rules'], queryFn: () => api<Rule[]>('/notifications/rules') });
  const editable = perm('settings.update');
  const update = async (r: Rule, patch: Partial<Rule>) => {
    try {
      await api(`/notifications/rules/${r.id}`, { method: 'PATCH', body: patch });
      qc.invalidateQueries({ queryKey: ['rules'] });
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    }
  };
  const add = async () => {
    const d = Number(prompt(t.settings.daysBefore, '14'));
    if (!d) return;
    try {
      await api('/notifications/rules', { method: 'POST', body: { daysBefore: d, channels: ['IN_APP', 'EMAIL'] } });
      qc.invalidateQueries({ queryKey: ['rules'] });
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    }
  };
  const remove = async (r: Rule) => {
    if (!confirm(`${t.common.delete} ${r.daysBefore}?`)) return;
    await api(`/notifications/rules/${r.id}`, { method: 'DELETE' });
    qc.invalidateQueries({ queryKey: ['rules'] });
  };
  return (
    <Card>
      <CardHeader
        title={t.settings.rules}
        action={
          editable && (
            <Button size="sm" variant="outline" onClick={add}>
              <Plus className="size-3.5" />
              {t.settings.addRule}
            </Button>
          )
        }
      />
      <Table>
        <thead>
          <tr>
            <Th>{t.settings.daysBefore}</Th>
            <Th>{t.settings.channels}</Th>
            <Th>{t.settings.notifyOwner}</Th>
            <Th>{t.settings.notifyTenant}</Th>
            <Th>{t.settings.active}</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {data?.map((r) => (
            <tr key={r.id}>
              <Td className="font-semibold">{r.daysBefore}</Td>
              <Td>
                <div className="flex flex-wrap gap-3">
                  {CHANNELS.map((c) => (
                    <Checkbox
                      key={c}
                      label={c}
                      disabled={!editable}
                      checked={r.channels.includes(c)}
                      onChange={(on) => {
                        const next = on ? [...r.channels, c] : r.channels.filter((x) => x !== c);
                        if (next.length) update(r, { channels: next });
                      }}
                    />
                  ))}
                </div>
              </Td>
              <Td>
                <Checkbox label="" srLabel={t.settings.notifyOwner} disabled={!editable} checked={r.notifyOwner} onChange={(v) => update(r, { notifyOwner: v })} />
              </Td>
              <Td>
                <Checkbox label="" srLabel={t.settings.notifyTenant} disabled={!editable} checked={r.notifyTenant} onChange={(v) => update(r, { notifyTenant: v })} />
              </Td>
              <Td>
                <Checkbox label="" srLabel={t.settings.active} disabled={!editable} checked={r.isActive} onChange={(v) => update(r, { isActive: v })} />
              </Td>
              <Td>
                {editable && (
                  <Button size="icon" variant="ghost" onClick={() => remove(r)}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

function Users() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { data } = useQuery({ queryKey: ['users'], queryFn: () => api<User[]>('/users') });
  const [open, setOpen] = useState(false);
  const [permsFor, setPermsFor] = useState<User | null>(null);
  const [editing, setEditing] = useState<User | null>(null);
  const [ev, setEv] = useState({ name: '', email: '', phone: '', receiveReminders: true });
  const [deleting, setDeleting] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const openEdit = (u: User) => {
    setEv({ name: u.name, email: u.email, phone: u.phone ?? '', receiveReminders: u.receiveReminders });
    setEditing(u);
  };
  const saveEdit = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      await api(`/users/${editing.id}`, { method: 'PATCH', body: { name: ev.name.trim(), email: ev.email.trim(), phone: ev.phone.trim() || null, receiveReminders: ev.receiveReminders } });
      toast.success(t.common.saved);
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['me'] });
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/users/${deleting.id}`, { method: 'DELETE' });
      toast.success(t.settings.userDeleted);
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ['users'] });
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const [v, setV] = useState({ name: '', email: '', role: 'STAFF' as Role, password: '', department: '' as Department | '' });
  // admin sets a temporary password; the user must replace it at first sign-in
  const [resetFor, setResetFor] = useState<User | null>(null);
  const [tempPw, setTempPw] = useState('');
  const saveTempPw = async () => {
    if (!resetFor || !isStrongPassword(tempPw)) return;
    await patch(resetFor, { password: tempPw });
    toast.success(t.common.saved);
    setResetFor(null);
    setTempPw('');
  };
  const create = async () => {
    try {
      await api('/users', { method: 'POST', body: { ...v, department: v.department || null, locale } });
      toast.success(t.common.saved);
      setOpen(false);
      setV({ name: '', email: '', role: 'STAFF', password: '', department: '' });
      qc.invalidateQueries({ queryKey: ['users'] });
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    }
  };
  const patch = async (u: User, body: Record<string, unknown>) => {
    try {
      await api(`/users/${u.id}`, { method: 'PATCH', body });
      qc.invalidateQueries({ queryKey: ['users'] });
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    }
  };
  return (
    <Card>
      <CardHeader
        title={t.settings.users}
        action={
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            <Plus className="size-3.5" />
            {t.settings.addUser}
          </Button>
        }
      />
      <Table>
        <thead>
          <tr>
            <Th>{t.common.name}</Th>
            <Th>{t.common.email}</Th>
            <Th>{t.settings.role}</Th>
            <Th>{t.settings.active}</Th>
            <Th>{t.settings.lastLogin}</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {data?.map((u) => (
            <tr key={u.id}>
              <Td className="font-medium">
                {u.name}
                {u.id === me?.id && (
                  <Badge tone="teal" className="ms-2">
                    you
                  </Badge>
                )}
              </Td>
              <Td className="text-xs" dir="ltr">
                {u.email}
              </Td>
              <Td>
                <Select value={u.role} disabled={u.id === me?.id} onChange={(e) => patch(u, { role: e.target.value })} className="h-8 w-36 text-xs">
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {t.role[r]}
                    </option>
                  ))}
                </Select>
                {u.department && <p className="mt-1 text-[11px] text-muted">{t.dept[u.department]}</p>}
              </Td>
              <Td>
                <Checkbox label="" srLabel={t.settings.active} disabled={u.id === me?.id} checked={Boolean(u.isActive)} onChange={(c) => patch(u, { isActive: c })} />
              </Td>
              <Td className="text-xs text-muted">{fmtDateTime(u.lastLoginAt, locale)}</Td>
              <Td className="whitespace-nowrap">
                <Button size="sm" variant="ghost" onClick={() => openEdit(u)} aria-label={t.settings.editUser} title={t.settings.editUser}>
                  <Pencil className="size-3.5" aria-hidden />
                  {t.common.edit}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setPermsFor(u)}>
                  <ShieldCheck className="size-3.5" aria-hidden />
                  {t.permissions.button}
                </Button>
                {u.id !== me?.id && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setTempPw('');
                      setResetFor(u);
                    }}
                  >
                    {t.settings.changePassword}
                  </Button>
                )}
                {u.id !== me?.id && (
                  <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDeleting(u)} aria-label={t.settings.deleteUser} title={t.settings.deleteUser}>
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                )}
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <PermissionsModal user={permsFor} users={data ?? []} open={!!permsFor} onClose={() => setPermsFor(null)} />
      <Modal
        open={!!editing}
        onClose={() => !busy && setEditing(null)}
        title={t.settings.editUser}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)} disabled={busy}>
              {t.common.cancel}
            </Button>
            <Button onClick={saveEdit} loading={busy} disabled={ev.name.trim().length < 2 || !ev.email.includes('@')}>
              {t.common.save}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={`${t.common.name} *`}>
            <Input value={ev.name} onChange={(e) => setEv({ ...ev, name: e.target.value })} />
          </Field>
          <Field label={`${t.common.email} *`}>
            <Input dir="ltr" type="email" value={ev.email} onChange={(e) => setEv({ ...ev, email: e.target.value })} />
          </Field>
          <Field label={t.settings.phone}>
            <Input dir="ltr" type="tel" value={ev.phone} onChange={(e) => setEv({ ...ev, phone: e.target.value })} />
          </Field>
          <div className="flex items-end pb-2">
            <Checkbox label={t.settings.receiveReminders} checked={ev.receiveReminders} onChange={(c) => setEv({ ...ev, receiveReminders: c })} />
          </div>
        </div>
      </Modal>
      <Modal
        open={!!deleting}
        onClose={() => !busy && setDeleting(null)}
        title={t.settings.deleteUser}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)} disabled={busy}>
              {t.common.cancel}
            </Button>
            <Button variant="danger" onClick={remove} loading={busy}>
              {t.common.yesDelete}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed">{t.settings.deleteUserConfirm.replace('{name}', deleting?.name ?? '')}</p>
      </Modal>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t.settings.addUser}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button onClick={create} disabled={!v.name || !v.email || !isStrongPassword(v.password)}>
              {t.common.create}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t.common.name}>
            <Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </Field>
          <Field label={t.common.email}>
            <Input dir="ltr" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />
          </Field>
          <Field label={t.dept.label} hint={t.dept.hint} className="sm:col-span-2">
            <Select
              value={v.department}
              onChange={(e) => {
                const d = e.target.value as Department | '';
                setV({ ...v, department: d, role: d ? DEPT_ROLE[d] : v.role });
              }}
            >
              <option value="">{t.dept.none}</option>
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {t.dept[d]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t.settings.role}>
            <Select value={v.role} disabled={Boolean(v.department)} onChange={(e) => setV({ ...v, role: e.target.value as Role })}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {t.role[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t.settings.password} hint={t.auth.tempHint} className="sm:col-span-2">
            <Input type="password" autoComplete="new-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} />
          </Field>
          <PasswordChecklist value={v.password} className="sm:col-span-2" />
        </div>
      </Modal>
      <Modal
        open={!!resetFor}
        onClose={() => setResetFor(null)}
        title={`${t.settings.changePassword} — ${resetFor?.name ?? ''}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetFor(null)}>
              {t.common.cancel}
            </Button>
            <Button onClick={saveTempPw} disabled={!isStrongPassword(tempPw)}>
              {t.common.save}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <Field label={t.settings.newPassword} hint={t.auth.tempHint}>
            <Input type="password" autoComplete="new-password" value={tempPw} onChange={(e) => setTempPw(e.target.value)} />
          </Field>
          <PasswordChecklist value={tempPw} />
        </div>
      </Modal>
    </Card>
  );
}

function Profile() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [rem, setRem] = useState(true);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  useEffect(() => {
    if (me) {
      setName(me.name);
      setPhone(me.phone ?? '');
      setRem(me.receiveReminders);
    }
  }, [me]);
  const save = async () => {
    if (pw.newPassword && !isStrongPassword(pw.newPassword)) return toast.error(t.auth.weak);
    try {
      await api('/auth/me', { method: 'PATCH', body: { name, phone: phone || null, receiveReminders: rem, ...(pw.newPassword ? pw : {}) } });
      toast.success(t.common.saved);
      setPw({ currentPassword: '', newPassword: '' });
      qc.invalidateQueries({ queryKey: ['me'] });
    } catch (e) {
      if (!isApprovalPending(e)) toast.error((e as Error).message);
    }
  };
  return (
    <Card>
      <CardHeader
        title={t.settings.myProfile}
        action={
          <Button size="sm" onClick={save}>
            {t.common.save}
          </Button>
        }
      />
      <div className="grid grid-cols-1 gap-4 px-5 pb-5 sm:grid-cols-2">
        <Field label={t.common.name}>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t.common.phone}>
          <Input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        <Field label={t.settings.currentPassword}>
          <Input type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
        </Field>
        <Field label={t.settings.newPassword}>
          <Input type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
        </Field>
        {pw.newPassword && <PasswordChecklist value={pw.newPassword} className="sm:col-span-2" />}
        <Checkbox label={t.tenants.reminders} checked={rem} onChange={setRem} />
      </div>
    </Card>
  );
}

export default function SettingsPage() {
  const { t } = useI18n();
  const can = useCan();
  return (
    <>
      <PageHeader
        title={t.settings.title}
        subtitle={t.settings.subtitle}
        actions={
          <a href="/api/docs" target="_blank" rel="noreferrer">
            <Button variant="outline">
              <BookOpen className="size-4" />
              {t.settings.apiDocs}
            </Button>
          </a>
        }
      />
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[200px_1fr]">
        <nav aria-label={t.settings.title} className="hidden lg:block">
          <ul className="sticky top-24 space-y-0.5 text-[14px]">
            {[
              ['general', t.settings.general],
              ['rules', t.settings.rules],
              ...(can('ADMIN') ? [['users', t.settings.users]] : []),
              ['profile', t.settings.myProfile],
            ].map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="block rounded-[6px] px-3 py-2 font-semibold text-fg/75 transition-colors duration-[180ms] hover:bg-sunken hover:text-fg">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-6">
          <div id="general" className="scroll-mt-24"><GeneralSettings /></div>
          <div id="rules" className="scroll-mt-24"><Rules /></div>
          {can('ADMIN') && <div id="users" className="scroll-mt-24"><Users /></div>}
          <div id="profile" className="scroll-mt-24"><Profile /></div>
        </div>
      </div>
    </>
  );
}
