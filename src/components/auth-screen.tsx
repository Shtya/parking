'use client';

import { motion, useReducedMotion } from 'motion/react';
import { Languages } from 'lucide-react';
import { D, EASE_OUT } from '@/lib/motion';
import { BuildingBackdrop, BuildingMark } from './building-hero';
import { Button } from './ui';
import { useI18n } from './providers';

/** The building photo with one centred glass card — used by the password pages (reset link, first sign-in). */
export function AuthScreen({ title, subtitle, children }: { title: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode }) {
  const { t, locale, setLocale } = useI18n();
  const reduce = useReducedMotion();
  return (
    <main className="relative min-h-dvh overflow-hidden text-white">
      <BuildingBackdrop />
      <header className="relative z-10 flex items-center justify-between gap-4 px-5 pt-5 sm:px-8 sm:pt-7">
        <div className="flex items-center gap-3">
          <BuildingMark />
          <span className="leading-tight">
            <span className="block text-[15px] font-extrabold">{t.portal.platform}</span>
            <span className="block text-[12px] text-white/70">
              {t.portal.building} · {t.portal.city}
            </span>
          </span>
        </div>
        <Button variant="ghost" size="sm" className="text-white hover:bg-white/10" onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}>
          <Languages className="size-4" />
          {t.common.language}
        </Button>
      </header>
      <div className="relative z-10 grid min-h-[calc(100dvh-80px)] place-items-center px-5 py-10">
        <motion.section
          aria-labelledby="auth-h"
          className="w-full max-w-[440px] rounded-sheet bg-surface/92 p-6 text-fg shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)] ring-1 ring-white/20 backdrop-blur-xl sm:p-8"
          {...(reduce ? {} : { initial: { opacity: 0, y: 24, scale: 0.98 }, animate: { opacity: 1, y: 0, scale: 1 }, transition: { duration: D.std + 0.3, ease: EASE_OUT, delay: 0.3 } })}
        >
          <h1 id="auth-h" className="text-[22px] leading-tight font-extrabold tracking-tight">
            {title}
          </h1>
          {subtitle && <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </motion.section>
      </div>
    </main>
  );
}
