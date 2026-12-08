import { ContractBilling, ContractStatus, SpotDesignation, SpotKind, type Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { today, daysBetween, isoDate } from '../lib/dates';
import { getSettings } from '../lib/settings';

/**
 * Live spot status.
 *  RENTED_UNIT  مؤجّر مع الوحدة (included with the office lease)
 *  RENTED_PAID  مؤجّر مدفوع (extra, paid)
 *  RENTED_FREE  إضافي غير مدفوع (extra, not charged)
 *  INACTIVE / ACCESSIBLE / CIVIL_DEFENSE = designated by the building, not rentable
 */
export const SPOT_STATUSES = ['AVAILABLE', 'RENTED_UNIT', 'RENTED_PAID', 'RENTED_FREE', 'EXPIRING', 'EXPIRED', 'INACTIVE', 'ACCESSIBLE', 'CIVIL_DEFENSE'] as const;
export type SpotStatus = (typeof SPOT_STATUSES)[number];
const RENTED_BY_KIND: Record<SpotKind, SpotStatus> = { INCLUDED: 'RENTED_UNIT', PAID: 'RENTED_PAID', FREE: 'RENTED_FREE' };
const BY_DESIGNATION: Partial<Record<SpotDesignation, SpotStatus>> = { OUT_OF_SERVICE: 'INACTIVE', ACCESSIBLE: 'ACCESSIBLE', CIVIL_DEFENSE: 'CIVIL_DEFENSE' };

export interface SpotState {
  status: SpotStatus;
  kind?: SpotKind;
  daysLeft?: number;
  contract?: { id: string; number: string; startDate: string; endDate: string; status: ContractStatus; needsReview: boolean };
  tenant?: { id: string; nameAr: string; nameEn: string | null; code: string | null };
}

/** Derives the live status of each spot from contracts (single source of truth = contracts). */
export async function computeSpotStates(where: Prisma.SpotWhereInput = {}): Promise<Map<string, SpotState>> {
  const [settings, spots] = await Promise.all([
    getSettings(),
    prisma.spot.findMany({
      where,
      select: {
        id: true,
        isActive: true,
        designation: true,
        contractSpots: {
          where: { contract: { status: { in: [ContractStatus.ACTIVE, ContractStatus.EXPIRED] }, archivedAt: null } },
          select: {
            kind: true,
            contract: {
              select: {
                id: true, number: true, startDate: true, endDate: true, status: true, needsReview: true, billing: true,
                tenant: { select: { id: true, nameAr: true, nameEn: true, code: true } },
              },
            },
          },
        },
      },
    }),
  ]);
  const now = today();
  const out = new Map<string, SpotState>();
  for (const s of spots) {
    const designated = BY_DESIGNATION[s.designation] ?? (s.isActive ? undefined : 'INACTIVE');
    if (designated) {
      out.set(s.id, { status: designated });
      continue;
    }
    // daily (visitor floor) bookings only count while they run: before / after it the spot is simply free
    const relevant = s.contractSpots.filter((cs) => cs.contract.billing !== ContractBilling.DAILY || (cs.contract.status === ContractStatus.ACTIVE && cs.contract.startDate <= now && cs.contract.endDate >= now));
    const sorted = [...relevant].sort((a, b) => b.contract.endDate.getTime() - a.contract.endDate.getTime());
    const active = sorted.find((cs) => cs.contract.status === ContractStatus.ACTIVE);
    const pick = active ?? sorted[0];
    if (!pick) {
      out.set(s.id, { status: 'AVAILABLE' });
      continue;
    }
    const c = pick.contract;
    const daysLeft = daysBetween(now, c.endDate);
    let status: SpotStatus;
    if (c.status === ContractStatus.EXPIRED || daysLeft < 0) status = 'EXPIRED';
    else if (c.billing !== ContractBilling.DAILY && daysLeft <= settings.expiringThresholdDays) status = 'EXPIRING';
    else status = RENTED_BY_KIND[pick.kind];
    out.set(s.id, {
      status,
      kind: pick.kind,
      daysLeft,
      contract: { id: c.id, number: c.number, startDate: isoDate(c.startDate), endDate: isoDate(c.endDate), status: c.status, needsReview: c.needsReview },
      tenant: c.tenant,
    });
  }
  return out;
}

export function summarize(states: Iterable<SpotState>) {
  const counts = Object.fromEntries(SPOT_STATUSES.map((k) => [k, 0])) as Record<SpotStatus, number>;
  for (const s of states) counts[s.status]++;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const RENTED = counts.RENTED_UNIT + counts.RENTED_PAID + counts.RENTED_FREE;
  const occupied = RENTED + counts.EXPIRING;
  const reserved = counts.INACTIVE + counts.ACCESSIBLE + counts.CIVIL_DEFENSE;
  const usable = total - reserved;
  return { total, ...counts, RENTED, reserved, occupied, occupancyRate: usable ? Math.round((occupied / usable) * 1000) / 10 : 0 };
}
