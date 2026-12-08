'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, Languages, Lock, Mail, MailCheck } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { D, EASE_OUT } from '@/lib/motion';
import { Button, Field, Input, cn } from '@/components/ui';
import { BuildingBackdrop, BuildingMark } from '@/components/building-hero';
import { DEPARTMENTS } from '@/components/departments';
import { useI18n } from '@/components/providers';
import type { User } from '@/lib/types';

/** Where to go after signing in: the page the user asked for, otherwise the departments portal. */
const target = (next: string | null) => (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login') ? next : '/portal');
/** A password set by the administrator must be replaced first. */
const after = (user: User, next: string | null) => (user.mustChangePassword ? '/change-password' : target(next));

type Mode = 'login' | 'forgot' | 'sent';

/** "Forgot password": always the same answer, so nobody can find out which e-mails have accounts. */
function ForgotForm({ onBack, onSent }: { onBack: () => void; onSent: () => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api('/auth/forgot', { method: 'POST', body: { email } });
      onSent();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label={t.login.email}>
        <Input type="email" icon={<Mail />} autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className="h-12" dir="ltr" />
      </Field>
      {error && (
        <p role="alert" className="rounded-input bg-danger-soft px-3 py-2.5 text-sm font-semibold text-danger">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" loading={loading}>
        {t.auth.send}
      </Button>
      <BackLink onClick={onBack} />
    </form>
  );
}

function BackLink({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center justify-center gap-1.5 text-[13px] font-bold text-accent hover:underline">
      <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden />
      {t.auth.backToLogin}
    </button>
  );
}

function LoginForm({ onForgot }: { onForgot: () => void }) {
  const { t, locale, setLocale } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next');
  const qc = useQueryClient();

  useEffect(() => {
    let cancelled = false;
    api<User>('/auth/me')
      .then((user) => {
        if (cancelled) return;
        qc.setQueryData(['me'], user);
        router.replace(after(user, next));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [qc, router, next]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api<{ user: User }>('/auth/login', { method: 'POST', body: { email, password } });
      qc.setQueryData(['me'], res.user);
      if (res.user.locale !== locale && (res.user.locale === 'ar' || res.user.locale === 'en')) setLocale(res.user.locale);
      router.replace(after(res.user, params.get('next')));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? t.login.invalid : (err as Error).message);
      setLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label={t.login.email}>
        <Input type="email" icon={<Mail />} autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-12" dir="ltr" aria-invalid={!!error} />
      </Field>
      <Field
        label={
          <span className="flex items-center justify-between gap-2">
            {t.login.password}
            <button type="button" onClick={onForgot} className="text-[12px] font-bold text-accent hover:underline">
              {t.auth.forgot}
            </button>
          </span>
        }
      >
        <Input type="password" icon={<Lock />} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className="h-12" dir="ltr" aria-invalid={!!error} />
      </Field>
      {error && (
        <motion.p role="alert" initial={{ x: 0 }} animate={{ x: [0, -6, 6, -3, 0] }} transition={{ duration: 0.35 }} className="rounded-input bg-danger-soft px-3 py-2.5 text-sm font-semibold text-danger">
          {error}
        </motion.p>
      )}
      <Button type="submit" size="lg" className="w-full" loading={loading}>
        {t.login.submit}
      </Button>
    </form>
  );
}

export default function LoginPage() {
  const { t, locale, setLocale } = useI18n();
  const reduce = useReducedMotion();
  const rise = (delay: number) => (reduce ? {} : { initial: { opacity: 0, y: 18 }, animate: { opacity: 1, y: 0 }, transition: { duration: D.std + 0.25, ease: EASE_OUT, delay } });
  const words = t.portal.building.split(' ');
  const [mode, setMode] = useState<Mode>('login');

  return (
    <main className="relative min-h-dvh overflow-hidden text-white">
      <BuildingBackdrop />

      <header className="relative z-10 flex items-center justify-between gap-4 px-5 pt-5 sm:px-8 sm:pt-7">
        <motion.div className="flex items-center gap-3" {...rise(0.1)}>
          <BuildingMark />
          <span className="leading-tight">
            <span className="block text-[15px] font-extrabold">{t.portal.platform}</span>
            <span className="block text-[12px] text-white/70">
              {t.portal.building} · {t.portal.city}
            </span>
          </span>
        </motion.div>
        <Button variant="ghost" size="sm" className="text-white hover:bg-white/10" onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}>
          <Languages className="size-4" />
          {t.common.language}
        </Button>
      </header>

      <div className="relative z-10 mx-auto grid min-h-[calc(100dvh-80px)] max-w-[1400px] grid-cols-1 items-end gap-8 px-5 pt-10 pb-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-14 lg:pb-14">
        {/* the building, its name and what the platform will hold */}
        <section className="pb-2 lg:pb-6">
          <motion.p className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12px] font-bold tracking-wide text-[#ffd58a] ring-1 ring-white/15 backdrop-blur-md" {...rise(0.3)}>
            <span className="size-1.5 rounded-full bg-[#ffd58a]" />
            {t.portal.platform}
          </motion.p>
          <h1 className="text-[clamp(2.1rem,1.4rem+3.2vw,4.4rem)] leading-[1.05] font-extrabold tracking-tight text-[#ffd58a] drop-shadow-[0_2px_24px_rgba(0,0,0,0.35)]">
            {words.map((w, i) => (
              <span key={i} className="inline-block overflow-hidden pb-1 align-bottom">
                <motion.span className="inline-block" initial={reduce ? false : { y: '105%' }} animate={{ y: 0 }} transition={{ duration: D.std + 0.3, ease: EASE_OUT, delay: 0.45 + i * 0.09 }}>
                  {w}
                  {i < words.length - 1 ? ' ' : ''}
                </motion.span>
              </span>
            ))}
          </h1>
          <motion.p className="mt-4 max-w-[52ch] text-[15px] leading-relaxed text-white/80 sm:text-[17px]" {...rise(0.9)}>
            {t.portal.tagline}
          </motion.p>
          <ul className="mt-6 flex flex-wrap gap-2">
            {DEPARTMENTS.map((d, i) => (
              <motion.li
                key={d.key}
                {...(reduce ? {} : { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { duration: D.std, ease: EASE_OUT, delay: 1.1 + i * 0.08 } })}
                className={cn(
                  'flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-semibold ring-1 backdrop-blur-md',
                  d.live ? 'bg-[#ffd58a]/90 text-[#2b1d00] ring-[#ffd58a]' : 'bg-white/8 text-white/75 ring-white/15',
                )}
              >
                <d.icon className="size-3.5" aria-hidden />
                {t.portal.depts[d.key].title}
                <span className={cn('rounded-full px-1.5 text-[10px] font-bold', d.live ? 'bg-[#2b1d00]/15' : 'bg-white/10')}>{d.live ? t.portal.live : t.portal.soon}</span>
              </motion.li>
            ))}
          </ul>
        </section>

        {/* sign-in */}
        <motion.section
          aria-labelledby="signin-h"
          className="rounded-sheet bg-surface/92 p-6 text-fg shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)] ring-1 ring-white/20 backdrop-blur-xl sm:p-8"
          {...(reduce ? {} : { initial: { opacity: 0, y: 28, scale: 0.98 }, animate: { opacity: 1, y: 0, scale: 1 }, transition: { duration: D.std + 0.35, ease: EASE_OUT, delay: 0.6 } })}
        >
          <h2 id="signin-h" className="text-[22px] leading-tight font-extrabold tracking-tight">
            {mode === 'login' ? t.portal.signInTitle : t.auth.forgotTitle}
          </h2>
          <p className="mt-1.5 mb-6 text-[14px] text-muted">{mode === 'login' ? t.portal.signInSub : mode === 'forgot' ? t.auth.forgotSub : ''}</p>
          {mode === 'login' && (
            <Suspense>
              <LoginForm onForgot={() => setMode('forgot')} />
            </Suspense>
          )}
          {mode === 'forgot' && <ForgotForm onBack={() => setMode('login')} onSent={() => setMode('sent')} />}
          {mode === 'sent' && (
            <div className="space-y-5">
              <p role="status" className="flex gap-3 rounded-input bg-success-soft px-3.5 py-3 text-[14px] leading-relaxed font-semibold text-success">
                <MailCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
                {t.auth.sent}
              </p>
              <BackLink onClick={() => setMode('login')} />
            </div>
          )}
        </motion.section>
      </div>
    </main>
  );
}
