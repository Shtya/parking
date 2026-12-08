import { AttachmentKind, ContractBilling, ContractStatus, Prisma, Role, SpotKind } from '@prisma/client';
import { z } from '../lib/zod';
import { prisma } from '../lib/prisma';
import { badRequest, conflict, notFound, forbidden } from '../lib/errors';
import { annualEnd, addDays, toDateOnly, today, isoDate, daysBetween } from '../lib/dates';
import { getSettings } from '../lib/settings';
import type { AuthUser } from '../middleware/auth';
import { audit } from '../lib/audit';

type Tx = Prisma.TransactionClient;
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const ContractSpotInput = z.object({
  spotId: z.string(),
  kind: z.nativeEnum(SpotKind).default(SpotKind.PAID),
  annualPrice: z.number().min(0).optional(),
});
export const AllocationInput = z.object({
  floorCode: z.string(),
  quantity: z.number().int().min(1),
  kind: z.nativeEnum(SpotKind).default(SpotKind.PAID),
  annualPrice: z.number().min(0).optional(),
});

export const ContractInput = z
  .object({
    tenantId: z.string(),
    /** ANNUAL = yearly contract (default) · DAILY = visitor floor (2F) booking: priced per spot per day, no Ejar, no minimum */
    billing: z.nativeEnum(ContractBilling).default(ContractBilling.ANNUAL),
    startDate: DATE,
    endDate: DATE.optional(),
    spots: z.array(ContractSpotInput).default([]),
    allocations: z.array(AllocationInput).default([]),
    annualAmount: z.number().min(0).optional(),
    notes: z.string().nullable().optional(),
    status: z.enum([ContractStatus.DRAFT, ContractStatus.ACTIVE]).default(ContractStatus.ACTIVE),
    /** ADMIN / OWNER only: allow fewer spots than the tenant minimum */
    allowBelowMinimum: z.boolean().default(false),
    /** id returned by POST /api/attachments — the signed Ejar contract (PDF). Required for active contracts with included or paid spots. */
    ejarAttachmentId: z.string().optional(),
    /** رقم العقد الإلكتروني في منصة إيجار — required together with the PDF for included / paid spots */
    ejarNumber: z.string().trim().max(40).nullable().optional(),
  })
  .openapi('ContractInput');
export type ContractInputT = z.infer<typeof ContractInput>;

export const RenewInput = z
  .object({
    startDate: DATE.optional(),
    endDate: DATE.optional(),
    spots: z.array(ContractSpotInput).optional(),
    allocations: z.array(AllocationInput).optional(),
    annualAmount: z.number().min(0).optional(),
    priceIncreasePercent: z.number().min(-100).max(500).optional(),
    notes: z.string().nullable().optional(),
    allowBelowMinimum: z.boolean().default(false),
    /** the renewed contract's Ejar copy (PDF) */
    ejarAttachmentId: z.string().optional(),
    /** رقم العقد الإلكتروني في منصة إيجار — required together with the PDF for included / paid spots */
    ejarNumber: z.string().trim().max(40).nullable().optional(),
  })
  .openapi('RenewInput');

export const TerminateInput = z.object({ date: DATE.optional(), reason: z.string().min(2) }).openapi('TerminateInput');

export const ArchiveInput = z.object({ ids: z.array(z.string()).min(1).max(500), reason: z.string().trim().min(2).max(500) }).openapi('ArchiveInput');

/** Lines that need the Ejar copy: anything included with the office or paid (free extras do not). */
const needsEjar = (kinds: SpotKind[]) => kinds.some((k) => k === SpotKind.INCLUDED || k === SpotKind.PAID);

/** Links an uploaded (still unattached) Ejar PDF to the contract. Only the uploader can use their file. */
async function linkEjar(tx: Tx, contractId: string, attachmentId: string, user: AuthUser) {
  const a = await tx.contractAttachment.findUnique({ where: { id: attachmentId }, select: { id: true, contractId: true, uploadedById: true } });
  if (!a) throw badRequest('The Ejar contract file was not found — upload it again', undefined, 'EJAR_NOT_FOUND');
  if (a.contractId && a.contractId !== contractId) throw badRequest('This file is already attached to another contract', undefined, 'EJAR_IN_USE');
  if (!a.contractId && a.uploadedById && a.uploadedById !== user.id) throw forbidden('You can only attach files you uploaded');
  // one current Ejar copy per contract: older copies stay as OTHER (history)
  await tx.contractAttachment.updateMany({ where: { contractId, kind: AttachmentKind.EJAR, id: { not: a.id } }, data: { kind: AttachmentKind.OTHER } });
  await tx.contractAttachment.update({ where: { id: a.id }, data: { contractId, kind: AttachmentKind.EJAR } });
}

function requireEjar(status: ContractStatus, kinds: SpotKind[], attachmentId: string | undefined, ejarNumber: string | null | undefined) {
  if (status !== ContractStatus.ACTIVE || !needsEjar(kinds)) return;
  if (!ejarNumber?.trim())
    throw badRequest('Enter the Ejar electronic contract number — required for spots included with the office or paid extras', undefined, 'EJAR_NUMBER_REQUIRED');
  if (!attachmentId)
    throw badRequest('Attach the approved Ejar contract copy (PDF) — required for spots included with the office or paid extras', undefined, 'EJAR_REQUIRED');
}

export async function nextContractNumber(tx: Tx, year: number) {
  const { contractNumberPrefix } = await getSettings(tx);
  const prefix = `${contractNumberPrefix}-${year}-`;
  const last = await tx.contract.findFirst({ where: { number: { startsWith: prefix } }, orderBy: { number: 'desc' }, select: { number: true } });
  const n = last ? parseInt(last.number.slice(prefix.length), 10) + 1 : 1;
  return `${prefix}${String(n).padStart(4, '0')}`;
}

/** No spot may belong to two ACTIVE/DRAFT contracts whose periods overlap. */
export async function assertSpotsFree(tx: Tx, spotIds: string[], start: Date, end: Date, excludeContractIds: string[] = []) {
  if (!spotIds.length) return;
  const clashes = await tx.contractSpot.findMany({
    where: {
      spotId: { in: spotIds },
      contractId: { notIn: excludeContractIds },
      contract: { status: { in: [ContractStatus.ACTIVE, ContractStatus.DRAFT] }, startDate: { lte: end }, endDate: { gte: start } },
    },
    include: { spot: { select: { label: true, floor: { select: { code: true } } } }, contract: { select: { number: true, tenant: { select: { nameAr: true } } } } },
  });
  if (clashes.length) {
    throw conflict(
      `${clashes.length} spot(s) are already rented in an overlapping contract`,
      clashes.map((c) => ({ spot: `${c.spot.floor.code}-${c.spot.label}`, contract: c.contract.number, tenant: c.contract.tenant.nameAr })),
      'SPOT_UNAVAILABLE',
    );
  }
}

/** Days of a daily booking, both ends included (start = end → 1 day). */
export const bookingDays = (start: Date, end: Date) => daysBetween(start, end) + 1;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Prices every line. ANNUAL: price per spot per year. DAILY: the given price is per spot per day and
 * the stored line price is the whole booking (rate × days), so totals stay a plain sum everywhere.
 */
async function buildLines(
  tx: Tx, spots: z.infer<typeof ContractSpotInput>[], allocations: z.infer<typeof AllocationInput>[], increase = 0,
  billing: ContractBilling = ContractBilling.ANNUAL, days = 1,
) {
  const settings = await getSettings(tx);
  const daily = billing === ContractBilling.DAILY;
  const ids = [...new Set(spots.map((s) => s.spotId))];
  if (ids.length !== spots.length) throw badRequest('Duplicate spot in contract');
  const dbSpots = await tx.spot.findMany({ where: { id: { in: ids } }, include: { floor: { select: { code: true, dailyRental: true } } } });
  if (dbSpots.length !== ids.length) throw badRequest('One or more spots do not exist');
  const inactive = dbSpots.filter((s) => !s.isActive);
  if (inactive.length) throw badRequest(`Spot(s) out of service: ${inactive.map((s) => s.label).join(', ')}`);
  // the visitor floor is only booked by the day, every other floor only yearly
  const wrongFloor = dbSpots.filter((s) => s.floor.dailyRental !== daily);
  if (wrongFloor.length)
    throw badRequest(
      daily ? 'Daily bookings can only use visitor-floor spots' : 'Visitor-floor spots are booked by the day — use a daily (2F) contract',
      { spots: wrongFloor.map((s) => `${s.floor.code}-${s.label}`) }, daily ? 'DAILY_FLOOR_ONLY' : 'DAILY_FLOOR_SPOT',
    );
  if (daily && allocations.length) throw badRequest('Daily bookings use numbered visitor-floor spots only', undefined, 'DAILY_FLOOR_ONLY');
  if (daily && spots.some((s) => s.kind === SpotKind.INCLUDED)) throw badRequest('Daily bookings are paid or free spots only', undefined, 'DAILY_KIND');
  const factor = 1 + increase / 100;
  const spotLines = spots.map((s) => {
    const spot = dbSpots.find((d) => d.id === s.spotId)!;
    // included-with-office and free extras are never charged
    const unit = daily ? settings.pricing.DAILY : settings.pricing[spot.type as 'STANDARD' | 'VIP' | 'OUTSIDE'];
    const base = s.kind !== SpotKind.PAID ? 0 : (s.annualPrice ?? unit ?? 0) * (daily ? days : 1);
    return { spotId: s.spotId, kind: s.kind, annualPrice: new Prisma.Decimal(round2(base * factor)) };
  });
  const floors = await tx.floor.findMany({ where: { code: { in: allocations.map((a) => a.floorCode.toUpperCase()) } } });
  const allocLines = allocations.map((a) => {
    const floor = floors.find((f) => f.code === a.floorCode.toUpperCase());
    if (!floor) throw badRequest(`Unknown floor ${a.floorCode}`);
    const base = a.kind !== SpotKind.PAID ? 0 : (a.annualPrice ?? settings.pricing.OUTSIDE);
    return { floorId: floor.id, quantity: a.quantity, kind: a.kind, annualPrice: new Prisma.Decimal(Math.round(base * factor * 100) / 100) };
  });
  const total = spotLines.reduce((a, l) => a + Number(l.annualPrice), 0) + allocLines.reduce((a, l) => a + Number(l.annualPrice) * l.quantity, 0);
  const count = spotLines.length + allocLines.reduce((a, l) => a + l.quantity, 0);
  return { spotLines, allocLines, total: round2(total), count, vatPercent: settings.vatPercent };
}

const vatOf = (amount: number, percent: number) => round2((amount * percent) / 100);

/** External clients (events / visitors) only book the visitor floor by the day. */
async function assertClient(tx: Tx, tenantId: string, billing: ContractBilling) {
  const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { isExternal: true } });
  if (!t) throw notFound('Tenant');
  if (t.isExternal && billing !== ContractBilling.DAILY) throw badRequest('External clients can only book visitor-floor spots by the day', undefined, 'EXTERNAL_DAILY_ONLY');
}

async function assertMinimum(tx: Tx, tenantId: string, count: number, allowBelow: boolean, user: AuthUser) {
  const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) throw notFound('Tenant');
  if (count < tenant.minSpots) {
    if (!allowBelow) throw badRequest(`Each office must rent at least ${tenant.minSpots} spots (got ${count})`, { minSpots: tenant.minSpots, count }, 'BELOW_MINIMUM');
    if (user.role === Role.STAFF) throw forbidden('Only ADMIN or OWNER can approve contracts below the minimum');
  }
  return tenant;
}

const TX = { timeout: 30_000, maxWait: 10_000 };

export async function createContract(input: ContractInputT, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const daily = input.billing === ContractBilling.DAILY;
    const start = toDateOnly(input.startDate);
    // a daily booking defaults to one day; an annual contract to one year
    const end = input.endDate ? toDateOnly(input.endDate) : daily ? start : annualEnd(start);
    if (daily ? end < start : end <= start) throw badRequest(daily ? 'End date cannot be before the start date' : 'End date must be after start date');
    await assertClient(tx, input.tenantId, input.billing);
    const lines = await buildLines(tx, input.spots, input.allocations, 0, input.billing, bookingDays(start, end));
    if (daily && !lines.count) throw badRequest('Choose at least one spot');
    if (!daily) await assertMinimum(tx, input.tenantId, lines.count, input.allowBelowMinimum, user);
    await assertSpotsFree(tx, lines.spotLines.map((l) => l.spotId), start, end);
    if (!daily) requireEjar(input.status, [...lines.spotLines, ...lines.allocLines].map((l) => l.kind), input.ejarAttachmentId, input.ejarNumber);
    const amount = input.annualAmount ?? lines.total;
    const contract = await tx.contract.create({
      data: {
        number: await nextContractNumber(tx, start.getUTCFullYear()),
        tenantId: input.tenantId, startDate: start, endDate: end, status: input.status, billing: input.billing,
        ejarNumber: daily ? null : input.ejarNumber?.trim() || null,
        annualAmount: amount, vatAmount: vatOf(amount, lines.vatPercent), notes: input.notes,
        spots: { create: lines.spotLines }, allocations: { create: lines.allocLines },
      },
    });
    if (input.ejarAttachmentId && !daily) await linkEjar(tx, contract.id, input.ejarAttachmentId, user);
    await audit(user.id, 'CREATE', 'Contract', contract.id, { number: contract.number, billing: input.billing, spots: lines.spotLines.length }, tx);
    return contract;
  }, TX);
}

export async function renewContract(id: string, input: z.infer<typeof RenewInput>, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const old = await tx.contract.findUnique({ where: { id }, include: { spots: true, allocations: { include: { floor: true } }, renewedBy: true } });
    if (!old) throw notFound('Contract');
    if (old.renewedBy) throw conflict(`Contract already renewed by ${old.renewedBy.number}`);
    if (old.billing === ContractBilling.DAILY) throw badRequest('Daily bookings are not renewed — create a new booking', undefined, 'DAILY_NO_RENEW');
    if (!([ContractStatus.ACTIVE, ContractStatus.EXPIRED] as ContractStatus[]).includes(old.status)) throw badRequest(`Cannot renew a ${old.status} contract`);
    const start = input.startDate ? toDateOnly(input.startDate) : addDays(old.endDate, 1);
    const end = input.endDate ? toDateOnly(input.endDate) : annualEnd(start);
    if (end <= start) throw badRequest('End date must be after start date');
    const spots = input.spots ?? old.spots.map((s) => ({ spotId: s.spotId, kind: s.kind, annualPrice: Number(s.annualPrice) }));
    const allocations = input.allocations ?? old.allocations.map((a) => ({ floorCode: a.floor.code, quantity: a.quantity, kind: a.kind, annualPrice: Number(a.annualPrice) }));
    const lines = await buildLines(tx, spots, allocations, input.priceIncreasePercent ?? 0);
    await assertMinimum(tx, old.tenantId, lines.count, input.allowBelowMinimum, user);
    await assertSpotsFree(tx, lines.spotLines.map((l) => l.spotId), start, end, [old.id]);
    requireEjar(ContractStatus.ACTIVE, [...lines.spotLines, ...lines.allocLines].map((l) => l.kind), input.ejarAttachmentId, input.ejarNumber);
    const created = await tx.contract.create({
      data: {
        number: await nextContractNumber(tx, start.getUTCFullYear()),
        tenantId: old.tenantId, startDate: start, endDate: end, status: ContractStatus.ACTIVE,
        annualAmount: input.annualAmount ?? lines.total, vatAmount: vatOf(input.annualAmount ?? lines.total, lines.vatPercent),
        notes: input.notes ?? old.notes, renewedFromId: old.id, ejarNumber: input.ejarNumber?.trim() || null,
        spots: { create: lines.spotLines }, allocations: { create: lines.allocLines },
      },
    });
    if (input.ejarAttachmentId) await linkEjar(tx, created.id, input.ejarAttachmentId, user);
    await tx.contract.update({ where: { id: old.id }, data: { status: ContractStatus.RENEWED } });
    await audit(user.id, 'RENEW', 'Contract', old.id, { from: old.number, to: created.number }, tx);
    return created;
  }, TX);
}

export async function terminateContract(id: string, input: z.infer<typeof TerminateInput>, user: AuthUser) {
  const c = await prisma.contract.findUnique({ where: { id } });
  if (!c || c.archivedAt) throw notFound('Contract');
  if (!([ContractStatus.ACTIVE, ContractStatus.DRAFT] as ContractStatus[]).includes(c.status)) throw badRequest(`Cannot terminate a ${c.status} contract`);
  const date = input.date ? toDateOnly(input.date) : today();
  const updated = await prisma.contract.update({
    where: { id },
    data: { status: ContractStatus.TERMINATED, terminatedAt: date, terminationReason: input.reason, endDate: date < c.endDate ? date : c.endDate },
  });
  await audit(user.id, 'TERMINATE', 'Contract', id, { reason: input.reason, date: isoDate(date) });
  return updated;
}

export async function updateContract(id: string, input: Partial<ContractInputT> & { needsReview?: boolean }, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const c = await tx.contract.findUnique({ where: { id } });
    if (!c) throw notFound('Contract');
    const editable = ([ContractStatus.ACTIVE, ContractStatus.DRAFT] as ContractStatus[]).includes(c.status);
    const data: Prisma.ContractUpdateInput = {};
    if (input.notes !== undefined) data.notes = input.notes;
    if (input.ejarNumber !== undefined) data.ejarNumber = input.ejarNumber?.trim() || null;
    if (input.needsReview !== undefined) data.needsReview = input.needsReview;
    if (input.status && c.status === ContractStatus.DRAFT) data.status = input.status;
    const start = input.startDate ? toDateOnly(input.startDate) : c.startDate;
    const daily = c.billing === ContractBilling.DAILY;
    const end = input.endDate ? toDateOnly(input.endDate) : input.startDate ? (daily ? start : annualEnd(start)) : c.endDate;
    if (input.startDate || input.endDate) {
      if (!editable) throw badRequest('Dates can only be changed on active or draft contracts');
      if (daily ? end < start : end <= start) throw badRequest('End date must be after start date');
      data.startDate = start;
      data.endDate = end;
    }
    // a daily booking is re-priced whenever its days change (stored line price = rate × days)
    if (input.spots || input.allocations || (daily && (input.startDate || input.endDate))) {
      if (!editable) throw badRequest('Spots can only be changed on active or draft contracts');
      const current = await tx.contract.findUniqueOrThrow({ where: { id }, include: { spots: true, allocations: { include: { floor: true } } } });
      const oldDays = daily ? bookingDays(c.startDate, c.endDate) : 1;
      const spots = input.spots ?? current.spots.map((s) => ({ spotId: s.spotId, kind: s.kind, annualPrice: round2(Number(s.annualPrice) / oldDays) }));
      const allocations = input.allocations ?? current.allocations.map((a) => ({ floorCode: a.floor.code, quantity: a.quantity, kind: a.kind, annualPrice: Number(a.annualPrice) }));
      const lines = await buildLines(tx, spots, allocations, 0, c.billing, bookingDays(start, end));
      if (!daily) await assertMinimum(tx, c.tenantId, lines.count, input.allowBelowMinimum ?? false, user);
      await assertSpotsFree(tx, lines.spotLines.map((l) => l.spotId), start, end, [id]);
      const hasEjar = (await tx.contractAttachment.count({ where: { contractId: id, kind: AttachmentKind.EJAR } })) > 0;
      if (!daily) requireEjar(
        input.status ?? c.status, [...lines.spotLines, ...lines.allocLines].map((l) => l.kind),
        hasEjar ? 'existing' : input.ejarAttachmentId, input.ejarNumber !== undefined ? input.ejarNumber : c.ejarNumber ?? (hasEjar ? 'existing' : null),
      );
      await tx.contractSpot.deleteMany({ where: { contractId: id } });
      await tx.contractAllocation.deleteMany({ where: { contractId: id } });
      data.spots = { create: lines.spotLines };
      data.allocations = { create: lines.allocLines };
      data.annualAmount = input.annualAmount ?? lines.total;
      data.vatAmount = vatOf(input.annualAmount ?? lines.total, lines.vatPercent);
    } else if (input.annualAmount !== undefined) {
      data.annualAmount = input.annualAmount;
      data.vatAmount = vatOf(input.annualAmount, (await getSettings(tx)).vatPercent);
    }
    const updated = await tx.contract.update({ where: { id }, data });
    if (input.ejarAttachmentId) await linkEjar(tx, id, input.ejarAttachmentId, user);
    await audit(user.id, 'UPDATE', 'Contract', id, input, tx);
    return updated;
  }, TX);
}

/**
 * Soft delete: contracts leave the active lists but every record stays for history / audit.
 * A running contract is cancelled first (its spots become free).
 */
export async function archiveContracts(input: z.infer<typeof ArchiveInput>, user: AuthUser) {
  return prisma.$transaction(async (tx) => {
    const list = await tx.contract.findMany({ where: { id: { in: input.ids }, archivedAt: null }, select: { id: true, number: true, status: true, endDate: true } });
    const now = today();
    for (const c of list) {
      const running = ([ContractStatus.ACTIVE, ContractStatus.DRAFT] as ContractStatus[]).includes(c.status);
      await tx.contract.update({
        where: { id: c.id },
        data: {
          archivedAt: new Date(), archivedById: user.id, archiveReason: input.reason,
          ...(running ? { status: ContractStatus.TERMINATED, terminatedAt: now, terminationReason: input.reason, endDate: now < c.endDate ? now : c.endDate } : {}),
        },
      });
    }
    await audit(user.id, 'ARCHIVE', 'Contract', null, { ids: list.map((c) => c.id), numbers: list.map((c) => c.number), reason: input.reason }, tx);
    return { archived: list.length };
  }, TX);
}

export async function restoreContract(id: string, user: AuthUser) {
  const c = await prisma.contract.findUnique({ where: { id } });
  if (!c) throw notFound('Contract');
  if (!c.archivedAt) throw badRequest('Contract is not archived');
  const r = await prisma.contract.update({ where: { id }, data: { archivedAt: null, archivedById: null, archiveReason: null } });
  await audit(user.id, 'RESTORE', 'Contract', id, { number: c.number });
  return r;
}

/** Marks ACTIVE contracts past their end date as EXPIRED. Returns affected contract ids. */
export async function expireOverdueContracts() {
  const overdue = await prisma.contract.findMany({ where: { status: ContractStatus.ACTIVE, endDate: { lt: today() } }, select: { id: true } });
  if (overdue.length) await prisma.contract.updateMany({ where: { id: { in: overdue.map((o) => o.id) } }, data: { status: ContractStatus.EXPIRED } });
  return overdue.map((o) => o.id);
}

/**
 * Prices a contract body without saving anything (approval details / previews).
 * Same rules as createContract; errors are returned as null so a description never fails.
 */
export async function quoteContract(raw: unknown) {
  try {
    // the stored request body is raw JSON: apply the same defaults as the API (kind = PAID …)
    const parsed = ContractInput.safeParse(raw);
    if (!parsed.success) return null;
    const body = parsed.data;
    const billing = body.billing ?? ContractBilling.ANNUAL;
    const start = body.startDate ? toDateOnly(body.startDate) : today();
    const end = body.endDate ? toDateOnly(body.endDate) : billing === ContractBilling.DAILY ? start : annualEnd(start);
    const days = bookingDays(start, end);
    const lines = await buildLines(prisma as unknown as Tx, body.spots ?? [], body.allocations ?? [], 0, billing, days);
    const amount = body.annualAmount ?? lines.total;
    const vatAmount = vatOf(amount, lines.vatPercent);
    return { billing, startDate: isoDate(start), endDate: isoDate(end), days, amount, vatPercent: lines.vatPercent, vatAmount, totalWithVat: round2(amount + vatAmount), count: lines.count };
  } catch {
    return null;
  }
}
