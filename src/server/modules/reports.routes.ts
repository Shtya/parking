import dayjs from 'dayjs';
import ExcelJS from 'exceljs';
import { ContractStatus, Role, SpotKind, type Prisma } from '@prisma/client';
import { z } from '../lib/zod';
import { prisma } from '../lib/prisma';
import { createRouter, route } from '../lib/route';
import { isoDate, today, addDays, daysBetween, toDateOnly } from '../lib/dates';
import { getSettings } from '../lib/settings';
import { can } from '../lib/permissions';
import type { ApiResponse } from '../lib/http';
import type { AuthUser } from '../middleware/auth';
import { SPOT_STATUSES, computeSpotStates, summarize, type SpotStatus } from './spot-status';

export const reportsRouter = createRouter();
const BASE = '/api/reports';
const ROLES = [Role.ADMIN, Role.OWNER, Role.STAFF];
type Lang = 'ar' | 'en';

// ───────────────────────── filters ─────────────────────────
const list = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []));
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();

const SpotFilters = z.object({
  lang: z.enum(['ar', 'en']).default('ar'),
  /** exports: '0' = leave the financial columns out (users with finance access may still choose to) */
  finance: z.enum(['0', '1']).optional(),
  floor: list, // B1,GF
  status: list, // AVAILABLE,RENTED_PAID,… (RENTED = any rented)
  kind: list, // INCLUDED,PAID,FREE
  tenantId: list,
  q: z.string().trim().optional(), // spot number, tenant, contract number
  endFrom: DATE,
  endTo: DATE,
  sort: z.enum(['floor', 'label', 'status', 'tenant', 'contract', 'end', 'daysLeft', 'price']).default('floor'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(5000).default(50),
});
type SpotFiltersT = z.infer<typeof SpotFilters>;

const ContractFilters = z.object({
  lang: z.enum(['ar', 'en']).default('ar'),
  /** exports: '0' = leave the financial columns out (users with finance access may still choose to) */
  finance: z.enum(['0', '1']).optional(),
  status: list, // ACTIVE,EXPIRED,…
  tenantId: list,
  floor: list,
  kind: list,
  q: z.string().trim().optional(),
  startFrom: DATE,
  startTo: DATE,
  endFrom: DATE,
  endTo: DATE,
  expiringWithinDays: z.coerce.number().int().min(0).max(730).optional(),
  needsReview: z.enum(['true', 'false']).optional(),
  ejarMissing: z.enum(['true', 'false']).optional(),
  archived: z.enum(['true', 'false', 'all']).default('false'),
  sort: z.enum(['number', 'tenant', 'status', 'start', 'end', 'daysLeft', 'count', 'amount']).default('end'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(5000).default(50),
});
type ContractFiltersT = z.infer<typeof ContractFilters>;

const TenantFilters = z.object({
  lang: z.enum(['ar', 'en']).default('ar'),
  /** exports: '0' = leave the financial columns out (users with finance access may still choose to) */
  finance: z.enum(['0', '1']).optional(),
  q: z.string().trim().optional(),
  tenantId: list,
  belowMinimum: z.enum(['true', 'false']).optional(),
  withContracts: z.enum(['true', 'false']).optional(),
  archived: z.enum(['true', 'false', 'all']).default('false'),
  sort: z.enum(['name', 'code', 'spots', 'contracts', 'amount', 'nextExpiry']).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(5000).default(50),
});
type TenantFiltersT = z.infer<typeof TenantFilters>;

const cmp = (a: unknown, b: unknown) => {
  if (a === b) return 0;
  if (a === null || a === undefined || a === '') return 1;
  if (b === null || b === undefined || b === '') return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'ar', { numeric: true });
};
function sortPage<T extends Record<string, unknown>>(rows: T[], key: string, dir: 'asc' | 'desc', page: number, pageSize: number) {
  const sorted = [...rows].sort((a, b) => (dir === 'asc' ? 1 : -1) * cmp(a[key], b[key]));
  return { total: rows.length, page, pageSize, rows: sorted.slice((page - 1) * pageSize, page * pageSize) };
}
const name = (lang: Lang, t: { nameAr: string; nameEn: string | null } | null | undefined) => (t ? (lang === 'ar' ? t.nameAr : t.nameEn ?? t.nameAr) : '');

// ───────────────────────── spots report ─────────────────────────
export interface SpotRow extends Record<string, unknown> {
  id: string;
  floorCode: string;
  floor: string;
  floorLevel: number;
  label: string;
  unnumbered: boolean;
  quantity: number;
  status: SpotStatus;
  kind: SpotKind | null;
  designationReason: string | null;
  tenantId: string | null;
  tenant: string;
  tenantCode: string | null;
  contractId: string | null;
  contract: string | null;
  start: string | null;
  end: string | null;
  daysLeft: number | null;
  price: number | null;
}

async function spotRows(f: SpotFiltersT): Promise<SpotRow[]> {
  const floorWhere: Prisma.SpotWhereInput = f.floor.length ? { floor: { code: { in: f.floor.map((x) => x.toUpperCase()) } } } : {};
  const [spots, states, prices, allocations] = await Promise.all([
    prisma.spot.findMany({ where: floorWhere, include: { floor: true }, orderBy: [{ floor: { level: 'asc' } }, { number: 'asc' }, { label: 'asc' }] }),
    computeSpotStates(floorWhere),
    prisma.contractSpot.findMany({
      where: { contract: { status: { in: [ContractStatus.ACTIVE, ContractStatus.EXPIRED] }, archivedAt: null }, ...(f.floor.length ? { spot: floorWhere } : {}) },
      select: { spotId: true, contractId: true, annualPrice: true },
    }),
    // unnumbered (external parking) rentals are listed as one row per contract line
    prisma.contractAllocation.findMany({
      where: { contract: { status: ContractStatus.ACTIVE, archivedAt: null }, ...(f.floor.length ? { floor: { code: { in: f.floor.map((x) => x.toUpperCase()) } } } : {}) },
      include: { floor: true, contract: { include: { tenant: true } } },
    }),
  ]);
  const now = today();
  const price = new Map(prices.map((p) => [`${p.spotId}:${p.contractId}`, Number(p.annualPrice)]));
  const rows: SpotRow[] = spots.map((s) => {
    const st = states.get(s.id)!;
    return {
      id: s.id, floorCode: s.floor.code, floor: f.lang === 'ar' ? s.floor.nameAr : s.floor.nameEn, floorLevel: s.floor.level, label: s.label, unnumbered: false, quantity: 1,
      status: st.status, kind: st.kind ?? null, designationReason: s.designation !== 'NONE' ? s.statusReason : null,
      tenantId: st.tenant?.id ?? null, tenant: name(f.lang, st.tenant), tenantCode: st.tenant?.code ?? null,
      contractId: st.contract?.id ?? null, contract: st.contract?.number ?? null, start: st.contract?.startDate ?? null, end: st.contract?.endDate ?? null,
      daysLeft: st.daysLeft ?? null, price: st.contract ? price.get(`${s.id}:${st.contract.id}`) ?? null : null,
    };
  });
  const threshold = (await getSettings()).expiringThresholdDays;
  for (const a of allocations) {
    const days = daysBetween(now, a.contract.endDate);
    const status: SpotStatus = days < 0 ? 'EXPIRED' : days <= threshold ? 'EXPIRING' : a.kind === 'INCLUDED' ? 'RENTED_UNIT' : a.kind === 'FREE' ? 'RENTED_FREE' : 'RENTED_PAID';
    rows.push({
      id: `alloc-${a.id}`, floorCode: a.floor.code, floor: f.lang === 'ar' ? a.floor.nameAr : a.floor.nameEn, floorLevel: a.floor.level,
      label: `×${a.quantity}`, unnumbered: true, quantity: a.quantity, status, kind: a.kind, designationReason: null,
      tenantId: a.contract.tenantId, tenant: name(f.lang, a.contract.tenant), tenantCode: a.contract.tenant.code,
      contractId: a.contractId, contract: a.contract.number, start: isoDate(a.contract.startDate), end: isoDate(a.contract.endDate), daysLeft: days,
      price: Number(a.annualPrice) * a.quantity,
    });
  }
  const q = f.q?.toLowerCase();
  const endFrom = f.endFrom, endTo = f.endTo;
  return rows.filter(
    (r) =>
      (!f.status.length || f.status.includes(r.status) || (f.status.includes('RENTED') && r.status.startsWith('RENTED_'))) &&
      (!f.kind.length || (r.kind && f.kind.includes(r.kind))) &&
      (!f.tenantId.length || (r.tenantId && f.tenantId.includes(r.tenantId))) &&
      (!endFrom || (r.end && r.end >= endFrom)) &&
      (!endTo || (r.end && r.end <= endTo)) &&
      (!q || r.label.toLowerCase() === q || r.tenant.toLowerCase().includes(q) || (r.tenantCode ?? '').toLowerCase().includes(q) || (r.contract ?? '').toLowerCase().includes(q)),
  );
}

// ───────────────────────── contracts report ─────────────────────────
async function contractRows(f: ContractFiltersT) {
  const now = today();
  const where: Prisma.ContractWhereInput = {
    ...(f.archived === 'all' ? {} : { archivedAt: f.archived === 'true' ? { not: null } : null }),
    ...(f.status.length ? { status: { in: f.status as ContractStatus[] } } : {}),
    ...(f.tenantId.length ? { tenantId: { in: f.tenantId } } : {}),
    ...(f.needsReview ? { needsReview: f.needsReview === 'true' } : {}),
    ...(f.ejarMissing === 'true' ? { attachments: { none: { kind: 'EJAR' } } } : f.ejarMissing === 'false' ? { attachments: { some: { kind: 'EJAR' } } } : {}),
    ...(f.expiringWithinDays !== undefined ? { status: ContractStatus.ACTIVE, endDate: { lte: addDays(now, f.expiringWithinDays) } } : {}),
    ...(f.startFrom || f.startTo ? { startDate: { ...(f.startFrom ? { gte: toDateOnly(f.startFrom) } : {}), ...(f.startTo ? { lte: toDateOnly(f.startTo) } : {}) } } : {}),
    ...(f.endFrom || f.endTo ? { endDate: { ...(f.endFrom ? { gte: toDateOnly(f.endFrom) } : {}), ...(f.endTo ? { lte: toDateOnly(f.endTo) } : {}) } } : {}),
    ...(f.floor.length
      ? { OR: [{ spots: { some: { spot: { floor: { code: { in: f.floor } } } } } }, { allocations: { some: { floor: { code: { in: f.floor } } } } }] }
      : {}),
    ...(f.kind.length ? { AND: [{ OR: [{ spots: { some: { kind: { in: f.kind as SpotKind[] } } } }, { allocations: { some: { kind: { in: f.kind as SpotKind[] } } } }] }] } : {}),
    ...(f.q
      ? {
          AND: [
            {
              OR: [
                { number: { contains: f.q, mode: 'insensitive' } },
                { ejarNumber: { contains: f.q, mode: 'insensitive' } },
                { tenant: { nameAr: { contains: f.q, mode: 'insensitive' } } },
                { tenant: { nameEn: { contains: f.q, mode: 'insensitive' } } },
                { tenant: { code: { contains: f.q, mode: 'insensitive' } } },
              ],
            },
          ],
        }
      : {}),
  };
  const contracts = await prisma.contract.findMany({
    where,
    include: {
      tenant: true,
      spots: { include: { spot: { include: { floor: true } } } },
      allocations: { include: { floor: true } },
      _count: { select: { attachments: { where: { kind: 'EJAR' } } } },
    },
  });
  return contracts.map((c) => {
    const byFloor = new Map<string, string[]>();
    c.spots.forEach((s) => byFloor.set(s.spot.floor.code, [...(byFloor.get(s.spot.floor.code) ?? []), s.spot.label]));
    const kinds = { INCLUDED: 0, PAID: 0, FREE: 0 } as Record<SpotKind, number>;
    c.spots.forEach((s) => (kinds[s.kind] += 1));
    c.allocations.forEach((a) => (kinds[a.kind] += a.quantity));
    return {
      id: c.id, number: c.number, ejarNumber: c.ejarNumber, tenantId: c.tenantId, tenant: name(f.lang, c.tenant), tenantCode: c.tenant.code, units: c.tenant.officeUnits,
      status: c.status, start: isoDate(c.startDate), end: isoDate(c.endDate), daysLeft: daysBetween(now, c.endDate),
      count: c.spots.length + c.allocations.reduce((a, x) => a + x.quantity, 0),
      included: kinds.INCLUDED, paid: kinds.PAID, free: kinds.FREE,
      spots: [...[...byFloor.entries()].map(([fl, l]) => `${fl}: ${l.join(', ')}`), ...c.allocations.map((a) => `${a.floor.code}: ×${a.quantity}`)].join(' | '),
      amount: Number(c.annualAmount), needsReview: c.needsReview, hasEjar: c._count.attachments > 0, archived: Boolean(c.archivedAt),
    };
  });
}

// ───────────────────────── tenants report ─────────────────────────
async function tenantRows(f: TenantFiltersT) {
  const now = today();
  const tenants = await prisma.tenant.findMany({
    where: {
      ...(f.archived === 'all' ? {} : { archivedAt: f.archived === 'true' ? { not: null } : null }),
      ...(f.tenantId.length ? { id: { in: f.tenantId } } : {}),
      ...(f.q
        ? { OR: [{ nameAr: { contains: f.q, mode: 'insensitive' } }, { nameEn: { contains: f.q, mode: 'insensitive' } }, { code: { contains: f.q, mode: 'insensitive' } }, { officeUnits: { contains: f.q } }] }
        : {}),
    },
    include: {
      contacts: { where: { isPrimary: true }, take: 1 },
      contracts: { where: { status: ContractStatus.ACTIVE, archivedAt: null }, include: { _count: { select: { spots: true } }, allocations: true } },
    },
  });
  return tenants
    .map((t) => {
      const spots = t.contracts.reduce((a, c) => a + c._count.spots + c.allocations.reduce((x, y) => x + y.quantity, 0), 0);
      const next = t.contracts.map((c) => c.endDate).sort((a, b) => a.getTime() - b.getTime())[0];
      return {
        id: t.id, name: name(f.lang, t), code: t.code, units: t.officeUnits,
        contact: t.contacts[0]?.name ?? null, phone: t.phone ?? t.contacts[0]?.phone ?? null, email: t.email ?? t.contacts[0]?.email ?? null,
        contracts: t.contracts.length, spots, minSpots: t.minSpots, belowMinimum: t.contracts.length > 0 && spots < t.minSpots,
        nextExpiry: next ? isoDate(next) : null, daysToExpiry: next ? daysBetween(now, next) : null,
        amount: t.contracts.reduce((a, c) => a + Number(c.annualAmount), 0), archived: Boolean(t.archivedAt),
      };
    })
    .filter((r) => (!f.belowMinimum || r.belowMinimum === (f.belowMinimum === 'true')) && (!f.withContracts || (r.contracts > 0) === (f.withContracts === 'true')));
}

// ───────────────────────── Excel ─────────────────────────
type Col = { key: string; ar: string; en: string; width?: number; fmt?: string; money?: boolean };

async function sendWorkbook(res: ApiResponse, user: AuthUser, fileName: string, sheetTitle: { ar: string; en: string }, cols: Col[], rows: Record<string, unknown>[], lang: Lang, filtersNote?: string, wantFinance = true) {
  const settings = await getSettings();
  const finance = wantFinance && (await can(user, 'finance.view'));
  const visible = cols.filter((c) => finance || !c.money);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Parking Management System';
  wb.created = new Date();
  const ws = wb.addWorksheet(sheetTitle[lang].slice(0, 31), { views: [{ rightToLeft: lang === 'ar', state: 'frozen', ySplit: 4 }] });
  ws.mergeCells(1, 1, 1, visible.length);
  ws.getCell(1, 1).value = `${settings.buildingName[lang]} — ${sheetTitle[lang]}`;
  ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: 'FF1446A0' } };
  ws.mergeCells(2, 1, 2, visible.length);
  ws.getCell(2, 1).value = `${lang === 'ar' ? 'تاريخ التقرير' : 'Generated'}: ${isoDate(new Date())} · ${lang === 'ar' ? 'عدد السجلات' : 'Rows'}: ${rows.length}`;
  ws.getCell(2, 1).font = { color: { argb: 'FF6B7280' } };
  ws.mergeCells(3, 1, 3, visible.length);
  ws.getCell(3, 1).value = filtersNote ?? '';
  ws.getCell(3, 1).font = { italic: true, color: { argb: 'FF6B7280' } };
  const header = ws.getRow(4);
  visible.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c[lang];
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1446A0' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    ws.getColumn(i + 1).width = c.width ?? 16;
    if (c.fmt) ws.getColumn(i + 1).numFmt = c.fmt;
  });
  header.height = 24;
  rows.forEach((r, i) => {
    const row = ws.addRow(visible.map((c) => r[c.key] ?? ''));
    if (i % 2) row.eachCell((cell) => (cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F2' } }));
  });
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + rows.length, column: visible.length } };
  const buffer = await wb.xlsx.writeBuffer();
  res.setHeader('content-disposition', `attachment; filename="${fileName}-${isoDate(new Date())}.xlsx"`);
  res.send(new Uint8Array(buffer as ArrayBuffer), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

export const STATUS_LABEL: Record<string, { ar: string; en: string }> = {
  AVAILABLE: { ar: 'متاح', en: 'Available' },
  RENTED_UNIT: { ar: 'مؤجّر مع الوحدة', en: 'Rented with unit' },
  RENTED_PAID: { ar: 'مؤجّر مدفوع', en: 'Rented (paid)' },
  RENTED_FREE: { ar: 'إضافي غير مدفوع', en: 'Extra (free)' },
  EXPIRING: { ar: 'قارب على الانتهاء', en: 'Expiring soon' },
  EXPIRED: { ar: 'منتهي', en: 'Expired' },
  INACTIVE: { ar: 'خارج الخدمة', en: 'Out of service' },
  ACCESSIBLE: { ar: 'ذوي الاحتياجات', en: 'Accessible' },
  CIVIL_DEFENSE: { ar: 'آليات الدفاع المدني', en: 'Civil defense' },
  ACTIVE: { ar: 'ساري', en: 'Active' },
  RENEWED: { ar: 'مُجدد', en: 'Renewed' },
  TERMINATED: { ar: 'ملغي', en: 'Cancelled' },
  DRAFT: { ar: 'مسودة', en: 'Draft' },
};
export const KIND_LABEL: Record<string, { ar: string; en: string }> = {
  INCLUDED: { ar: 'ضمن عقد المكتب', en: 'Included with office' },
  PAID: { ar: 'إضافي مدفوع', en: 'Extra (paid)' },
  FREE: { ar: 'إضافي غير مدفوع', en: 'Extra (free)' },
};
const tr = (lang: Lang, map: Record<string, { ar: string; en: string }>, v?: string | null) => (v ? map[v]?.[lang] ?? v : '');

const SPOT_COLS: Col[] = [
  { key: 'floor', ar: 'الطابق', en: 'Floor', width: 22 }, { key: 'label', ar: 'رقم المكان', en: 'Spot', width: 10 },
  { key: 'statusText', ar: 'الحالة', en: 'Status', width: 18 }, { key: 'kindText', ar: 'نوع الإيجار', en: 'Rent type', width: 18 },
  { key: 'tenant', ar: 'المستأجر', en: 'Tenant', width: 36 }, { key: 'contract', ar: 'رقم العقد', en: 'Contract', width: 16 },
  { key: 'start', ar: 'البداية', en: 'Start', width: 12 }, { key: 'end', ar: 'الانتهاء', en: 'End', width: 12 },
  { key: 'daysLeft', ar: 'الأيام المتبقية', en: 'Days left', width: 12 }, { key: 'price', ar: 'القيمة السنوية', en: 'Annual price', width: 14, fmt: '#,##0', money: true },
  { key: 'designationReason', ar: 'السبب / الملاحظة', en: 'Reason / note', width: 28 },
];
const CONTRACT_COLS: Col[] = [
  { key: 'number', ar: 'رقم العقد', en: 'Contract', width: 16 }, { key: 'ejarNumber', ar: 'رقم عقد إيجار', en: 'Ejar contract no.', width: 18 }, { key: 'tenant', ar: 'المستأجر', en: 'Tenant', width: 36 }, { key: 'units', ar: 'الوحدات', en: 'Units', width: 18 },
  { key: 'statusText', ar: 'الحالة', en: 'Status', width: 12 }, { key: 'start', ar: 'البداية', en: 'Start', width: 12 }, { key: 'end', ar: 'الانتهاء', en: 'End', width: 12 },
  { key: 'daysLeft', ar: 'الأيام المتبقية', en: 'Days left', width: 12 }, { key: 'count', ar: 'عدد الأماكن', en: 'Spots', width: 10 },
  { key: 'included', ar: 'مع الوحدة', en: 'With unit', width: 10 }, { key: 'paid', ar: 'مدفوع', en: 'Paid', width: 10 }, { key: 'free', ar: 'غير مدفوع', en: 'Free', width: 10 },
  { key: 'spots', ar: 'الأماكن', en: 'Spot numbers', width: 50 }, { key: 'amount', ar: 'القيمة السنوية', en: 'Annual amount', width: 16, fmt: '#,##0', money: true },
  { key: 'ejar', ar: 'عقد إيجار', en: 'Ejar copy', width: 10 }, { key: 'review', ar: 'تحتاج مراجعة', en: 'Review', width: 10 },
];
const TENANT_COLS: Col[] = [
  { key: 'name', ar: 'المستأجر', en: 'Tenant', width: 36 }, { key: 'code', ar: 'الاسم المختصر', en: 'Short name', width: 14 }, { key: 'units', ar: 'الوحدات', en: 'Units', width: 18 },
  { key: 'phone', ar: 'جوال المفوض', en: 'Representative mobile', width: 16 }, { key: 'email', ar: 'بريد المفوض', en: 'Representative email', width: 26 },
  { key: 'contracts', ar: 'العقود السارية', en: 'Active contracts', width: 10 }, { key: 'spots', ar: 'عدد الأماكن', en: 'Spots', width: 10 },
  { key: 'minSpots', ar: 'الحد الأدنى', en: 'Minimum', width: 10 }, { key: 'nextExpiry', ar: 'أقرب انتهاء', en: 'Next expiry', width: 12 },
  { key: 'amount', ar: 'القيمة السنوية', en: 'Annual amount', width: 16, fmt: '#,##0', money: true },
];

// ───────────────────────── JSON endpoints (table + PDF print) ─────────────────────────
route(reportsRouter, BASE, { method: 'get', path: '/spots', tag: 'Reports', summary: 'Spots report — every spot (and unnumbered rental) with tenant & contract, filterable', auth: ROLES, query: SpotFilters }, async ({ query }) => {
  const rows = await spotRows(query);
  const quantity = (k: (r: SpotRow) => boolean) => rows.filter(k).reduce((a, r) => a + r.quantity, 0);
  return {
    ...sortPage(rows, query.sort === 'end' ? 'end' : query.sort, query.dir, query.page, query.pageSize),
    summary: {
      spots: quantity(() => true),
      rented: quantity((r) => r.status.startsWith('RENTED_') || r.status === 'EXPIRING'),
      available: quantity((r) => r.status === 'AVAILABLE'),
      reserved: quantity((r) => ['INACTIVE', 'ACCESSIBLE', 'CIVIL_DEFENSE'].includes(r.status)),
      amount: rows.reduce((a, r) => a + (r.price ?? 0), 0),
    },
  };
});

route(reportsRouter, BASE, { method: 'get', path: '/contracts', tag: 'Reports', summary: 'Contracts report, filterable', auth: ROLES, query: ContractFilters }, async ({ query }) => {
  const rows = await contractRows(query);
  return { ...sortPage(rows, query.sort, query.dir, query.page, query.pageSize), summary: { contracts: rows.length, spots: rows.reduce((a, r) => a + r.count, 0), amount: rows.reduce((a, r) => a + r.amount, 0) } };
});

route(reportsRouter, BASE, { method: 'get', path: '/tenants', tag: 'Reports', summary: 'Tenants report, filterable', auth: ROLES, query: TenantFilters }, async ({ query }) => {
  const rows = await tenantRows(query);
  return { ...sortPage(rows, query.sort, query.dir, query.page, query.pageSize), summary: { tenants: rows.length, spots: rows.reduce((a, r) => a + r.spots, 0), amount: rows.reduce((a, r) => a + r.amount, 0) } };
});

/** Chart data for the reports page. Money fields are removed automatically for users without finance access. */
route(reportsRouter, BASE, { method: 'get', path: '/overview', tag: 'Reports', summary: 'Chart data: occupancy by floor, rent types, expiries, top tenants, revenue', auth: ROLES }, async () => {
  const now = today();
  const [floors, states, contracts] = await Promise.all([
    prisma.floor.findMany({ orderBy: { level: 'asc' }, include: { spots: { select: { id: true } } } }),
    computeSpotStates(),
    prisma.contract.findMany({
      where: { status: ContractStatus.ACTIVE, archivedAt: null },
      include: { tenant: { select: { id: true, nameAr: true, nameEn: true, code: true } }, spots: { include: { spot: { select: { floorId: true } } } }, allocations: true },
    }),
  ]);
  const byFloor = floors.map((f) => {
    const st = summarize(f.spots.map((s) => states.get(s.id)!).filter(Boolean));
    const lines = contracts.flatMap((c) => c.allocations.filter((a) => a.floorId === f.id));
    const un = { INCLUDED: 0, PAID: 0, FREE: 0 } as Record<SpotKind, number>;
    lines.forEach((a) => (un[a.kind] += a.quantity));
    const revenue =
      contracts.reduce((a, c) => a + c.spots.filter((s) => s.spot.floorId === f.id).reduce((x, s) => x + Number(s.annualPrice), 0), 0) +
      lines.reduce((a, l) => a + Number(l.annualPrice) * l.quantity, 0);
    const capacity = f.officialCapacity ?? st.total;
    const rented = st.RENTED_UNIT + un.INCLUDED + st.RENTED_PAID + un.PAID + st.RENTED_FREE + un.FREE + st.EXPIRING;
    return {
      code: f.code, nameAr: f.nameAr, nameEn: f.nameEn, capacity,
      withUnit: st.RENTED_UNIT + un.INCLUDED, paid: st.RENTED_PAID + un.PAID, free: st.RENTED_FREE + un.FREE,
      expiring: st.EXPIRING, expired: st.EXPIRED, available: Math.max(0, Math.min(st.AVAILABLE, capacity - rented)),
      reserved: st.INACTIVE + st.ACCESSIBLE + st.CIVIL_DEFENSE, rate: capacity ? Math.round((rented / capacity) * 1000) / 10 : 0, revenue: Math.round(revenue),
    };
  });
  const kinds = { INCLUDED: 0, PAID: 0, FREE: 0 } as Record<SpotKind, number>;
  contracts.forEach((c) => {
    c.spots.forEach((s) => (kinds[s.kind] += 1));
    c.allocations.forEach((a) => (kinds[a.kind] += a.quantity));
  });
  const statuses = summarize(states.values());
  // this month + the next 12 (an annual contract signed today ends in month 13)
  const timeline = Array.from({ length: 13 }, (_, i) => {
    const m = dayjs.utc(now).startOf('month').add(i, 'month');
    const inMonth = contracts.filter((c) => dayjs.utc(c.endDate).isSame(m, 'month'));
    return { month: m.format('YYYY-MM'), contracts: inMonth.length, amount: Math.round(inMonth.reduce((a, c) => a + Number(c.annualAmount), 0)) };
  });
  const perTenant = new Map<string, { id: string; nameAr: string; nameEn: string | null; code: string | null; spots: number; amount: number }>();
  contracts.forEach((c) => {
    const cur = perTenant.get(c.tenantId) ?? { ...c.tenant, spots: 0, amount: 0 };
    cur.spots += c.spots.length + c.allocations.reduce((a, x) => a + x.quantity, 0);
    cur.amount += Number(c.annualAmount);
    perTenant.set(c.tenantId, cur);
  });
  return {
    byFloor,
    kinds: { withUnit: kinds.INCLUDED, paid: kinds.PAID, free: kinds.FREE },
    statuses: Object.fromEntries(SPOT_STATUSES.map((s) => [s, statuses[s]])),
    timeline,
    topTenants: [...perTenant.values()].sort((a, b) => b.spots - a.spots).slice(0, 10),
    totals: { contracts: contracts.length, revenue: Math.round(contracts.reduce((a, c) => a + Number(c.annualAmount), 0)) },
  };
});

// ───────────────────────── Excel exports (same filters) ─────────────────────────
const note = (lang: Lang, q: Record<string, unknown>) => {
  const parts = Object.entries(q)
    .filter(([k, v]) => !['lang', 'page', 'pageSize', 'sort', 'dir', 'finance'].includes(k) && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length) && !(k === 'archived' && v === 'false'))
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') : String(v)}`);
  return parts.length ? `${lang === 'ar' ? 'الفلاتر' : 'Filters'}: ${parts.join(' · ')}` : '';
};

route(reportsRouter, BASE, { method: 'get', path: '/spots.xlsx', tag: 'Reports', summary: 'Spots report (Excel) — same filters as /reports/spots', auth: ROLES, query: SpotFilters, produces: 'xlsx' }, async ({ res, query, user }) => {
  const { rows } = sortPage(await spotRows(query), query.sort, query.dir, 1, 100_000);
  await sendWorkbook(res, user, 'spots', { ar: 'تقرير المواقف', en: 'Parking spots report' }, SPOT_COLS,
    rows.map((r) => ({ ...r, statusText: tr(query.lang, STATUS_LABEL, r.status), kindText: tr(query.lang, KIND_LABEL, r.kind) })), query.lang, note(query.lang, query), query.finance !== '0');
});

route(reportsRouter, BASE, { method: 'get', path: '/contracts.xlsx', tag: 'Reports', summary: 'Contracts report (Excel) — same filters as /reports/contracts', auth: ROLES, query: ContractFilters, produces: 'xlsx' }, async ({ res, query, user }) => {
  const { rows } = sortPage(await contractRows(query), query.sort, query.dir, 1, 100_000);
  await sendWorkbook(res, user, 'contracts', { ar: 'تقرير العقود', en: 'Contracts report' }, CONTRACT_COLS,
    rows.map((r) => ({ ...r, statusText: tr(query.lang, STATUS_LABEL, r.status), ejar: r.hasEjar ? '✓' : '—', review: r.needsReview ? '⚠' : '' })), query.lang, note(query.lang, query), query.finance !== '0');
});

route(reportsRouter, BASE, { method: 'get', path: '/tenants.xlsx', tag: 'Reports', summary: 'Tenants report (Excel) — same filters as /reports/tenants', auth: ROLES, query: TenantFilters, produces: 'xlsx' }, async ({ res, query, user }) => {
  const { rows } = sortPage(await tenantRows(query), query.sort, query.dir, 1, 100_000);
  await sendWorkbook(res, user, 'tenants', { ar: 'تقرير المستأجرين', en: 'Tenants report' }, TENANT_COLS, rows, query.lang, note(query.lang, query), query.finance !== '0');
});

route(reportsRouter, BASE, { method: 'get', path: '/occupancy.xlsx', tag: 'Reports', summary: 'Occupancy per floor (Excel)', auth: ROLES, query: z.object({ lang: z.enum(['ar', 'en']).default('ar') }), produces: 'xlsx' }, async ({ res, query, user }) => {
  const [floors, states, alloc] = await Promise.all([
    prisma.floor.findMany({ orderBy: { level: 'asc' }, include: { spots: { select: { id: true } } } }),
    computeSpotStates(),
    prisma.contractAllocation.groupBy({ by: ['floorId'], _sum: { quantity: true }, where: { contract: { status: ContractStatus.ACTIVE, archivedAt: null } } }),
  ]);
  const rows = floors.map((f) => {
    const s = summarize(f.spots.map((x) => states.get(x.id)!));
    const un = alloc.find((a) => a.floorId === f.id)?._sum.quantity ?? 0;
    const cap = f.officialCapacity ?? s.total;
    const occ = s.occupied + un;
    return {
      floor: query.lang === 'ar' ? f.nameAr : f.nameEn, capacity: cap, mapped: s.total, available: s.AVAILABLE, withUnit: s.RENTED_UNIT, paid: s.RENTED_PAID, free: s.RENTED_FREE,
      expiring: s.EXPIRING, expired: s.EXPIRED, reserved: s.reserved, unnumbered: un, rate: cap ? occ / cap : 0,
    };
  });
  await sendWorkbook(res, user, 'occupancy', { ar: 'تقرير الإشغال', en: 'Occupancy report' }, [
    { key: 'floor', ar: 'الطابق', en: 'Floor', width: 26 }, { key: 'capacity', ar: 'السعة', en: 'Capacity', width: 10 }, { key: 'mapped', ar: 'أماكن مرقمة', en: 'Numbered', width: 12 },
    { key: 'available', ar: 'متاح', en: 'Available', width: 10 }, { key: 'withUnit', ar: 'مؤجّر مع الوحدة', en: 'With unit', width: 14 }, { key: 'paid', ar: 'مؤجّر مدفوع', en: 'Paid', width: 12 },
    { key: 'free', ar: 'غير مدفوع', en: 'Free', width: 12 }, { key: 'expiring', ar: 'قارب على الانتهاء', en: 'Expiring', width: 14 }, { key: 'expired', ar: 'منتهي', en: 'Expired', width: 10 },
    { key: 'reserved', ar: 'مخصص / خارج الخدمة', en: 'Reserved', width: 16 }, { key: 'unnumbered', ar: 'مخصص بدون رقم', en: 'Unnumbered', width: 14 }, { key: 'rate', ar: 'نسبة الإشغال', en: 'Occupancy', width: 12, fmt: '0.0%' },
  ], rows, query.lang);
});
