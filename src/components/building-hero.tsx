'use client';

import { motion, useReducedMotion } from 'motion/react';
import { Building2 } from 'lucide-react';
import { cn } from './ui';

/** Tiny blurred copy of the photo: shown instantly while the real one loads. */
const BLUR =
  'data:image/webp;base64,UklGRq4AAABXRUJQVlA4IKIAAADQBgCdASooABYAPu1kqE2ppaOiNVQIATAdiWgAuzNQu/hAARfLwGZDsKUtu7SyBaCJmZz5swY/kTRebFKiSIAA/r9rhAfkDT/uAIW+RaAy/zPOtNOoNd/uTb1+0yTXJaAdspk+biyiFoMRldFeUPIa0zdNBdUUH3W2yFlRzhPsJQhAfANfq3QciTb9IcZulDff9vv13XLSMsAf3x8q0ygAAAA=';

/**
 * The building at dusk, full-bleed: a slow push-in (like a camera approaching the tower)
 * and one warm light sweep that echoes the lit bands on the façade.
 */
export function BuildingBackdrop({ className, shade = 'login' }: { className?: string; shade?: 'login' | 'portal' }) {
  const reduce = useReducedMotion();
  return (
    <div className={cn('absolute inset-0 overflow-hidden bg-[#0b1526]', className)} aria-hidden>
      <motion.div
        className="absolute inset-0 bg-cover bg-center"
        style={{ backgroundImage: `url(${BLUR})` }}
        initial={reduce ? false : { scale: 1.12 }}
        animate={{ scale: 1.02 }}
        transition={{ duration: 14, ease: [0.16, 1, 0.3, 1] }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/building-1920.webp"
          srcSet="/brand/building-960.webp 960w, /brand/building-1920.webp 1920w"
          sizes="100vw"
          alt=""
          fetchPriority="high"
          className="h-full w-full object-cover object-[50%_35%]"
        />
      </motion.div>
      {/* warm sweep across the façade, once */}
      {!reduce && (
        <motion.div
          className="pointer-events-none absolute inset-y-0 w-[45%] mix-blend-screen"
          style={{ background: 'linear-gradient(100deg, transparent 0%, rgba(255,200,120,0.18) 45%, rgba(255,226,170,0.28) 50%, rgba(255,200,120,0.18) 55%, transparent 100%)', filter: 'blur(6px)' }}
          initial={{ left: '-50%' }}
          animate={{ left: '110%' }}
          transition={{ duration: 3.2, ease: [0.65, 0, 0.35, 1], delay: 0.8 }}
        />
      )}
      {shade === 'login' ? (
        <>
          <div className="absolute inset-0 bg-[linear-gradient(to_top,rgba(6,12,24,0.92)_0%,rgba(6,12,24,0.35)_45%,rgba(6,12,24,0.15)_70%,rgba(6,12,24,0.55)_100%)]" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(6,12,24,0.45)_100%)]" />
        </>
      ) : (
        <div className="absolute inset-0 bg-[linear-gradient(to_top,rgba(6,12,24,0.95)_0%,rgba(6,12,24,0.55)_55%,rgba(6,12,24,0.35)_100%)]" />
      )}
    </div>
  );
}

/** Mark for the building-wide platform (the "P" stays the parking department's own mark). */
export function BuildingMark({ className }: { className?: string }) {
  return (
    <span className={cn('grid size-10 shrink-0 place-items-center rounded-[8px] bg-white/12 text-white ring-1 ring-white/25 backdrop-blur-md', className)} aria-hidden>
      <Building2 className="size-5" strokeWidth={1.8} />
    </span>
  );
}
