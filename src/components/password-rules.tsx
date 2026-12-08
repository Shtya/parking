'use client';

import { Check, Circle } from 'lucide-react';
import { cn } from './ui';
import { useI18n } from './providers';

/** Same rules as the server (src/server/lib/password.ts). */
const RULES = [
  { key: 'length', test: (p: string) => p.length >= 8 },
  { key: 'lower', test: (p: string) => /[a-z]/.test(p) },
  { key: 'upper', test: (p: string) => /[A-Z]/.test(p) },
  { key: 'number', test: (p: string) => /\d/.test(p) },
  { key: 'special', test: (p: string) => /[^A-Za-z0-9]/.test(p) },
] as const;

export const isStrongPassword = (p: string) => RULES.every((r) => r.test(p));

/** Live checklist under a new-password field: each requirement ticks as it is met. */
export function PasswordChecklist({ value, className }: { value: string; className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cn('rounded-input bg-sunken/70 px-3 py-2.5', className)} aria-live="polite">
      <p className="mb-1.5 text-[12px] font-bold text-muted">{t.auth.rulesTitle}</p>
      <ul className="grid gap-1 text-[12px] sm:grid-cols-2">
        {RULES.map((r) => {
          const ok = r.test(value);
          return (
            <li key={r.key} className={cn('flex items-center gap-1.5 transition-colors duration-150', ok ? 'font-semibold text-success' : 'text-muted')}>
              {ok ? <Check className="size-3.5 shrink-0" aria-hidden /> : <Circle className="size-3 shrink-0" aria-hidden />}
              <span>{t.auth.rules[r.key]}</span>
              <span className="sr-only">{ok ? '✓' : '✗'}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
