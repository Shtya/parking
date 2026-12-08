'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Lock, LogOut } from 'lucide-react';
import { api } from '@/lib/api';
import type { User } from '@/lib/types';
import { Button, Field, Input } from '@/components/ui';
import { AuthScreen } from '@/components/auth-screen';
import { PasswordChecklist, isStrongPassword } from '@/components/password-rules';
import { useI18n, useLogout } from '@/components/providers';

/** First sign-in with the password the administrator created: the user picks their own before anything else. */
export default function ChangePasswordPage() {
  const { t } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const logout = useLogout();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!isStrongPassword(password)) return setError(t.auth.weak);
    if (password !== confirm) return setError(t.auth.mismatch);
    setLoading(true);
    try {
      const user = await api<User>('/auth/me', { method: 'PATCH', body: { currentPassword: current, newPassword: password } });
      qc.setQueryData(['me'], user);
      toast.success(t.auth.changeDone);
      router.replace('/portal');
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  };

  return (
    <AuthScreen title={t.auth.changeTitle} subtitle={t.auth.changeSub}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t.auth.currentPassword}>
          <Input type="password" icon={<Lock />} autoComplete="current-password" required autoFocus value={current} onChange={(e) => setCurrent(e.target.value)} className="h-12" dir="ltr" />
        </Field>
        <Field label={t.auth.newPassword}>
          <Input type="password" icon={<Lock />} autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="h-12" dir="ltr" />
        </Field>
        <PasswordChecklist value={password} />
        <Field label={t.auth.confirmPassword} error={confirm && confirm !== password ? t.auth.mismatch : null}>
          <Input type="password" icon={<Lock />} autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} className="h-12" dir="ltr" />
        </Field>
        {error && (
          <p role="alert" className="rounded-input bg-danger-soft px-3 py-2.5 text-sm font-semibold text-danger">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" loading={loading} disabled={!current || !isStrongPassword(password) || password !== confirm}>
          {t.auth.save}
        </Button>
        <button type="button" onClick={logout} className="flex w-full items-center justify-center gap-1.5 text-[13px] font-bold text-muted hover:text-fg">
          <LogOut className="size-3.5 rtl:rotate-180" aria-hidden />
          {t.common.logout}
        </button>
      </form>
    </AuthScreen>
  );
}
