'use client';

import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Lock } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { Button, Field, Input } from '@/components/ui';
import { AuthScreen } from '@/components/auth-screen';
import { PasswordChecklist, isStrongPassword } from '@/components/password-rules';
import { useI18n } from '@/components/providers';

/** Opened from the "forgot password" e-mail: /reset-password?token=… */
function ResetForm() {
  const { t } = useI18n();
  const router = useRouter();
  const token = useSearchParams().get('token') ?? '';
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
      await api('/auth/reset', { method: 'POST', body: { token, password } });
      toast.success(t.auth.resetDone);
      router.replace('/login');
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'RESET_LINK_INVALID' ? t.auth.invalidLink : (err as Error).message);
      setLoading(false);
    }
  };

  if (!token)
    return (
      <div className="space-y-4">
        <p className="rounded-input bg-danger-soft px-3 py-2.5 text-sm font-semibold text-danger">{t.auth.invalidLink}</p>
        <Link href="/login" className="block text-center text-[13px] font-bold text-accent hover:underline">
          {t.auth.backToLogin}
        </Link>
      </div>
    );

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label={t.auth.newPassword}>
        <Input type="password" icon={<Lock />} autoComplete="new-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className="h-12" dir="ltr" />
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
      <Button type="submit" size="lg" className="w-full" loading={loading} disabled={!isStrongPassword(password) || password !== confirm}>
        {t.auth.save}
      </Button>
      <Link href="/login" className="block text-center text-[13px] font-bold text-accent hover:underline">
        {t.auth.backToLogin}
      </Link>
    </form>
  );
}

export default function ResetPasswordPage() {
  const { t } = useI18n();
  return (
    <AuthScreen title={t.auth.resetTitle} subtitle={t.auth.resetSub}>
      <Suspense>
        <ResetForm />
      </Suspense>
    </AuthScreen>
  );
}
