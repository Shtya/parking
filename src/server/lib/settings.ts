import type { Prisma } from '@prisma/client';
import { z } from './zod';
import { prisma } from './prisma';

export const SettingsSchema = z.object({
  buildingName: z.object({ ar: z.string(), en: z.string() }),
  currency: z.string().length(3),
  /** default annual price per spot type (SAR) — used for PAID spots. DAILY = price per spot per day on the visitor floor (2F). */
  pricing: z.object({ STANDARD: z.number().min(0), VIP: z.number().min(0), OUTSIDE: z.number().min(0), DAILY: z.number().min(0) }),
  /** VAT added after the contract value (percent) */
  vatPercent: z.number().min(0).max(100),
  /** a rented spot is shown as "expiring" when its contract ends within this many days */
  expiringThresholdDays: z.number().int().min(1).max(365),
  minSpotsPerTenant: z.number().int().min(1).max(50),
  /** extra owner e-mail addresses that receive reminders (besides OWNER users) */
  ownerEmails: z.array(z.string().email()),
  contractNumberPrefix: z.string().min(1).max(8),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  buildingName: { ar: 'مبنى ZBC التجاري', en: 'ZBC Commercial Building' },
  currency: 'SAR',
  pricing: { STANDARD: 6000, VIP: 9000, OUTSIDE: 3000, DAILY: 200 },
  vatPercent: 15,
  expiringThresholdDays: 60,
  minSpotsPerTenant: 2,
  ownerEmails: [],
  contractNumberPrefix: 'PK',
};

const KEY = 'general';

/** Pass the transaction client when called inside a transaction (see audit.ts). */
export async function getSettings(db: Pick<typeof prisma, 'appSetting'> | Prisma.TransactionClient = prisma): Promise<Settings> {
  const row = await db.appSetting.findUnique({ where: { key: KEY } });
  const stored = (row?.value as Partial<Settings>) ?? {};
  // the shaded category was removed (feedback 26/11): drop its old price if still stored
  const pricing = { ...DEFAULT_SETTINGS.pricing, ...(stored.pricing ?? {}) } as Record<string, number>;
  delete pricing.SHADED;
  return { ...DEFAULT_SETTINGS, ...stored, pricing: pricing as Settings['pricing'] };
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = SettingsSchema.parse({ ...(await getSettings()), ...patch });
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: next }, update: { value: next } });
  return next;
}
