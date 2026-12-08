import { Prisma } from '@prisma/client';

/**
 * Every response field that carries money. For users without the `finance.view` permission
 * these become null on the server, so no screen, export or API client can read them.
 */
export const MONEY_KEYS = new Set([
  'annualAmount',
  'annualPrice',
  'amount',
  'revenue',
  'annualRevenue',
  'monthlyRevenue',
  'revenueAtRisk',
  'pricing',
  'price',
  'vatAmount',
  'totalWithVat',
  'dailyRate',
]);


function isLeaf(v: unknown) {
  return v === null || typeof v !== 'object' || v instanceof Date || Prisma.Decimal.isDecimal(v) || Buffer.isBuffer(v) || v instanceof Uint8Array;
}

/** Deep copy with money fields replaced by null. */
export function maskFinance<T>(data: T): T {
  if (isLeaf(data)) return data;
  if (Array.isArray(data)) return data.map((x) => maskFinance(x)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    out[k] = MONEY_KEYS.has(k) ? null : maskFinance(v);
  }
  return out as T;
}
