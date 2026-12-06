'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'motion/react';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRight, Clock, Languages, LogOut, Moon, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';
import { api } from '@/lib/api';
import { fmtNumber } from '@/lib/format';
import { D, EASE_OUT } from '@/lib/motion';
import { Button, cn } from '@/components/ui';
import { BuildingBackdrop, BuildingMark } from '@/components/building-hero';
import { DEPARTMENTS, type DepartmentKey } from '@/components/departments';
import { useI18n, useLogout, useMe } from '@/components/providers';

interface DashboardTotals {
  totals: { occupancyRate: number; activeContracts: number };
}

/** The building's front door after sign-in: every department, parking live, the rest announced. */
export default function PortalPage() {
  const { t, locale, setLocale, dir } = useI18n();
  const { data: me } = useMe();
  const logout = useLogout();
  const { resolvedTheme, setTheme } = useTheme();
  const reduce = useReducedMotion();
  const [nudged, setNudged] = useState<DepartmentKey | null>(null);
  const stats = useQuery({ queryKey: ['dashboard'], queryFn: () => api<DashboardTotals>('/dashboard'), staleTime: 60_000 });
  const Arrow = dir === 'rtl' ? ArrowLeft : ArrowRight;
  const date = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());

  const soon = (key: DepartmentKey) => {
    setNudged(key);
    setTimeout(() => setNudged(null), 450);
    toast(t.portal.depts[key].title, { description: t.portal.soonToast, icon: <Clock className="size-4" /> });
  };

  return (
    <main className="min-h-dvh bg-bg">
      {/* the building as the header */}
      <header className="relative isolate overflow-hidden text-white">
        <BuildingBackdrop shade="portal" />
        <div className="relative z-10 mx-auto max-w-[1200px] px-5 pt-5 pb-24 sm:px-8 sm:pt-7 sm:pb-28">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <BuildingMark />
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-[15px] font-extrabold">{t.portal.platform}</span>
                <span className="block truncate text-[12px] text-white/70">
                  {t.portal.building} · {t.portal.city}
                </span>
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button variant="ghost" size="icon" className="text-white hover:bg-white/10" onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')} aria-label={t.common.language} title={t.common.language}>
                <Languages className="size-4" />
              </Button>
              <Button variant="ghost" size="icon" className="text-white hover:bg-white/10" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')} aria-label={t.common.theme} title={t.common.theme}>
                {resolvedTheme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </Button>
              <Button variant="ghost" size="sm" className="text-white hover:bg-white/10" onClick={logout}>
                <LogOut className="size-4 rtl:rotate-180" />
                <span className="hidden sm:inline">{t.common.logout}</span>
              </Button>
            </div>
          </div>
          <motion.div className="mt-12 sm:mt-16" {...(reduce ? {} : { initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0 }, transition: { duration: D.std + 0.3, ease: EASE_OUT, delay: 0.2 } })}>
            <p className="text-[13px] font-semibold text-[#ffd58a]">{date}</p>
            <h1 className="mt-2 text-[clamp(1.8rem,1.3rem+2.2vw,3rem)] leading-[1.1] font-extrabold tracking-tight">{t.portal.welcome.replace('{name}', me?.name ?? '')}</h1>
            <p className="mt-2 max-w-[56ch] text-[15px] text-white/75">{t.portal.tagline}</p>
          </motion.div>
        </div>
      </header>

      {/* departments */}
      <section aria-labelledby="depts-h" className="relative z-10 mx-auto -mt-16 max-w-[1200px] px-5 pb-12 sm:px-8">
        <h2 id="depts-h" className="sr-only">
          {t.portal.choose}
        </h2>
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {DEPARTMENTS.map((d, i) => {
            const copy = t.portal.depts[d.key];
            const inner = (
              <>
                <span className="flex items-start justify-between gap-3">
                  <span className="grid size-12 place-items-center rounded-[10px] text-white shadow-e1" style={{ background: d.live ? d.accent : 'color-mix(in oklab, var(--muted) 55%, transparent)' }}>
                    <d.icon className="size-6" strokeWidth={1.8} aria-hidden />
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold',
                      d.live ? 'bg-success-soft text-success' : 'bg-sunken text-muted',
                    )}
                  >
                    {d.live ? <span className="size-1.5 animate-pulse rounded-full bg-success" /> : <Clock className="size-3" aria-hidden />}
                    {d.live ? t.portal.live : t.portal.soon}
                  </span>
                </span>
                <span className="mt-5 block text-[18px] font-extrabold">{copy.title}</span>
                <span className="mt-1.5 block text-[13px] leading-relaxed text-muted">{copy.desc}</span>
                {d.key === 'parking' && (
                  <span className="mt-4 flex gap-5 border-t border-border/70 pt-3 text-[12px] text-muted">
                    <span>
                      <b className="font-sign block text-[20px] leading-none text-fg">{stats.data ? `${fmtNumber(stats.data.totals.occupancyRate, locale, 1)}%` : '—'}</b>
                      {t.portal.occupancy}
                    </span>
                    <span>
                      <b className="font-sign block text-[20px] leading-none text-fg">{stats.data ? fmtNumber(stats.data.totals.activeContracts, locale) : '—'}</b>
                      {t.portal.activeContracts}
                    </span>
                  </span>
                )}
                <span className={cn('mt-auto flex items-center gap-1.5 pt-5 text-[13px] font-bold', d.live ? 'text-accent' : 'text-muted')}>
                  {d.live ? t.portal.open : t.portal.soon}
                  {d.live && <Arrow className="size-4 transition-transform duration-[180ms] group-hover:translate-x-1 rtl:group-hover:-translate-x-1" aria-hidden />}
                </span>
              </>
            );
            const card = 'group flex h-full flex-col rounded-sheet bg-surface p-5 shadow-e2 ring-1 ring-border/60 transition-[transform,box-shadow] duration-[200ms] ease-out sm:p-6';
            return (
              <motion.li
                key={d.key}
                className={cn(d.key === 'parking' && 'lg:row-span-1')}
                {...(reduce ? {} : { initial: { opacity: 0, y: 22 }, animate: { opacity: 1, y: 0 }, transition: { duration: D.std + 0.2, ease: EASE_OUT, delay: 0.35 + i * 0.08 } })}
              >
                {d.live && d.href ? (
                  <Link href={d.href} className={cn(card, 'hover:-translate-y-1 hover:shadow-e3 focus-visible:ring-2 focus-visible:ring-accent')}>
                    {inner}
                  </Link>
                ) : (
                  <motion.button
                    type="button"
                    onClick={() => soon(d.key)}
                    animate={nudged === d.key ? { x: [0, -5, 5, -3, 0] } : undefined}
                    transition={{ duration: 0.35 }}
                    className={cn(card, 'w-full text-start opacity-90 hover:opacity-100')}
                    aria-disabled
                  >
                    {inner}
                  </motion.button>
                )}
              </motion.li>
            );
          })}
        </ul>
        <p className="mt-10 text-center text-[12px] text-muted">
          {t.portal.platform} · {t.portal.building}
        </p>
      </section>
    </main>
  );
}
