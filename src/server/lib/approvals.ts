import { Prisma, Role } from '@prisma/client';
import { prisma } from './prisma';
import { forbidden } from './errors';
import { logger } from './logger';
import type { PermissionKey } from './permissions';
import type { AuthUser } from '../middleware/auth';
import { emailChannel } from '../modules/notifications/channels';

export interface Summary {
  ar: string;
  en: string;
}

const LABELS: Record<PermissionKey, Summary> = {
  'contracts.create': { ar: 'إنشاء عقد', en: 'Create contract' },
  'contracts.update': { ar: 'تعديل عقد', en: 'Edit contract' },
  'contracts.renew': { ar: 'تجديد عقد', en: 'Renew contract' },
  'contracts.terminate': { ar: 'إلغاء عقد', en: 'Cancel contract' },
  'contracts.delete': { ar: 'حذف (أرشفة) عقود', en: 'Delete (archive) contracts' },
  'tenants.create': { ar: 'إضافة مستأجر', en: 'Add tenant' },
  'tenants.update': { ar: 'تعديل بيانات مستأجر', en: 'Edit tenant' },
  'tenants.delete': { ar: 'حذف مستأجر', en: 'Delete tenant' },
  'spots.edit': { ar: 'تعديل الأماكن / المخطط', en: 'Edit spots / layout' },
  'imports.commit': { ar: 'اعتماد استيراد Excel', en: 'Commit Excel import' },
  'settings.update': { ar: 'تعديل الإعدادات', en: 'Change settings' },
  'finance.view': { ar: 'عرض البيانات المالية', en: 'View financial data' },
  'attachments.view': { ar: 'عرض المرفقات', en: 'View attachments' },
  'attachments.download': { ar: 'تحميل المرفقات', en: 'Download attachments' },
};

const DESIGNATION: Record<string, Summary> = {
  NONE: { ar: 'إعادة للخدمة', en: 'back in service' },
  OUT_OF_SERVICE: { ar: 'خارج الخدمة', en: 'out of service' },
  ACCESSIBLE: { ar: 'مواقف ذوي الاحتياجات', en: 'accessible parking' },
  CIVIL_DEFENSE: { ar: 'مواقف آليات الدفاع المدني', en: 'civil defense vehicles' },
};
export const permissionLabel = (p: PermissionKey) => LABELS[p];

type Bag = Record<string, unknown>;

/** Unicode first-strong isolate: keeps Latin names, numbers and dates from reordering inside Arabic text. */
const iso = (v: unknown) => `⁨${String(v ?? '')}⁩`;

/** Human description of the held action, so the approver knows exactly what they approve. */
async function describe(permission: PermissionKey, params: Bag, body: Bag): Promise<Summary> {
  const base = LABELS[permission];
  const join = (detail?: Summary | null): Summary => (detail ? { ar: `${base.ar}: ${detail.ar}`, en: `${base.en}: ${detail.en}` } : base);
  try {
    if (permission === 'contracts.create') {
      const tenant = await prisma.tenant.findUnique({ where: { id: String(body.tenantId) }, select: { nameAr: true, nameEn: true } });
      const spots = Array.isArray(body.spots) ? body.spots.length : 0;
      const alloc = Array.isArray(body.allocations) ? (body.allocations as { quantity?: number }[]).reduce((a, x) => a + (x.quantity ?? 0), 0) : 0;
      const n = spots + alloc;
      return join({
        ar: `${iso(tenant?.nameAr ?? '—')} — ${iso(n)} مكان، من ${iso(body.startDate)}`,
        en: `${tenant?.nameEn ?? tenant?.nameAr ?? '—'} — ${n} spot(s), from ${body.startDate ?? ''}`,
      });
    }
    if ((permission === 'contracts.delete' || permission === 'tenants.delete') && Array.isArray(body.ids)) {
      const n = body.ids.length;
      const why = body.reason ? ` — ${String(body.reason)}` : '';
      return join({ ar: `${iso(n)} ${permission === 'contracts.delete' ? 'عقد' : 'مستأجر'}${why}`, en: `${n} ${permission === 'contracts.delete' ? 'contract(s)' : 'tenant(s)'}${why}` });
    }
    if (permission.startsWith('contracts.') && params.id) {
      const c = await prisma.contract.findUnique({ where: { id: String(params.id) }, select: { number: true, tenant: { select: { nameAr: true, nameEn: true } } } });
      const reason = permission === 'contracts.terminate' && body.reason ? ` — ${String(body.reason)}` : '';
      const pct = permission === 'contracts.renew' && body.priceIncreasePercent ? ` (${body.priceIncreasePercent}%)` : '';
      return join(c ? { ar: `${iso(c.number)} — ${iso(c.tenant.nameAr)}${pct && ` ${iso(pct.trim())}`}${reason}`, en: `${c.number} — ${c.tenant.nameEn ?? c.tenant.nameAr}${pct}${reason}` } : null);
    }
    if (permission === 'tenants.create') return join({ ar: String(body.nameAr ?? ''), en: String(body.nameEn ?? body.nameAr ?? '') });
    if (permission.startsWith('tenants.') && params.id) {
      const tn = await prisma.tenant.findUnique({ where: { id: String(params.id) }, select: { nameAr: true, nameEn: true } });
      const what = params.contactId ? { ar: ' (جهة اتصال)', en: ' (contact)' } : { ar: '', en: '' };
      return join(tn ? { ar: tn.nameAr + what.ar, en: (tn.nameEn ?? tn.nameAr) + what.en } : null);
    }
    if (permission === 'spots.edit') {
      if (Array.isArray(body.items)) return join({ ar: `حفظ مواضع ${iso(body.items.length)} مكان على المخطط`, en: `save ${body.items.length} spot position(s) on the plan` });
      if (params.id) {
        const sp = await prisma.spot.findUnique({ where: { id: String(params.id) }, select: { label: true, floor: { select: { code: true } } } });
        const key = typeof body.designation === 'string' ? body.designation : body.isActive === false ? 'OUT_OF_SERVICE' : body.isActive === true ? 'NONE' : null;
        const d = key ? DESIGNATION[key] : null;
        const why = body.statusReason ? ` (${String(body.statusReason)})` : '';
        const flag = d ? { ar: ` — ${d.ar}${why}`, en: ` — ${d.en}${why}` } : { ar: '', en: '' };
        return join(sp ? { ar: `${iso(`${sp.floor.code}-${sp.label}`)}${flag.ar}`, en: `${sp.floor.code}-${sp.label}${flag.en}` } : null);
      }
      return join({ ar: `${body.floorCode ?? ''}-${body.label ?? ''}`, en: `${body.floorCode ?? ''}-${body.label ?? ''}` });
    }
    if (permission === 'imports.commit' && params.id) {
      const b = await prisma.importBatch.findUnique({ where: { id: String(params.id) }, select: { fileName: true } });
      return join(b ? { ar: iso(b.fileName), en: b.fileName } : null);
    }
  } catch (err) {
    logger.warn({ err }, 'approval summary failed');
  }
  return base;
}

/** Stores the action as a pending request for the approver instead of running it. */
export async function holdForApproval(input: {
  permission: PermissionKey;
  method: string;
  routePath: string;
  params: unknown;
  query: unknown;
  body: unknown;
  user: AuthUser;
  /** approval chain in order; the request runs after the last one approves */
  approverIds: string[];
}) {
  // never the requester, no duplicates
  let chain = [...new Set(input.approverIds)].filter((id) => id !== input.user.id);
  if (!chain.length) {
    // rule without a valid approver → first active admin (never the requester)
    const admin = await prisma.user.findFirst({ where: { role: Role.ADMIN, isActive: true, id: { not: input.user.id } }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    if (!admin) throw forbidden('This action needs approval, but no approver is configured');
    chain = [admin.id];
  }
  const active = await prisma.user.count({ where: { id: { in: chain }, isActive: true } });
  if (active !== chain.length) throw forbidden('An approver in the chain is not active — ask an administrator to update your permissions');
  const approver = await prisma.user.findUniqueOrThrow({ where: { id: chain[0] }, select: { id: true, name: true, email: true, isActive: true, locale: true } });

  const params = (input.params ?? {}) as Bag;
  const body = (input.body ?? {}) as Bag;
  const summary = await describe(input.permission, params, body);
  const request = await prisma.approvalRequest.create({
    data: {
      permission: input.permission,
      method: input.method,
      routePath: input.routePath,
      params: params as Prisma.InputJsonValue,
      query: (input.query ?? {}) as Prisma.InputJsonValue,
      body: body as Prisma.InputJsonValue,
      summary: summary as unknown as Prisma.InputJsonValue,
      requesterId: input.user.id,
      approverId: approver.id,
      chain,
      step: 0,
    },
  });
  await notifyApprover(approver.id, input.user.name, summary, 0, chain.length);
  return { id: request.id, status: request.status, summary, approver: { id: approver.id, name: approver.name }, steps: chain.length };
}

/** Tells the approver of the current step (in-app + e-mail when enabled). */
export async function notifyApprover(approverId: string, requesterName: string, summary: Summary, step: number, steps: number) {
  const approver = await prisma.user.findUnique({ where: { id: approverId }, select: { id: true, email: true, locale: true } });
  if (!approver) return;
  const ar = approver.locale !== 'en';
  const stage = steps > 1 ? (ar ? ` (المرحلة ${iso(step + 1)} من ${iso(steps)})` : ` (step ${step + 1} of ${steps})`) : '';
  const title = ar ? `طلب موافقة من ${iso(requesterName)}${stage}: ${summary.ar}` : `Approval needed from ${requesterName}${stage}: ${summary.en}`;
  await prisma.notification.create({ data: { userId: approver.id, type: 'APPROVAL_REQUEST', title, body: ar ? 'افتح صفحة الموافقات للمراجعة.' : 'Open Approvals to review.', link: '/approvals' } });
  void emailChannel.send({ to: approver.email, subject: title, text: `${summary.ar}\n${summary.en}\n\n/approvals` }).catch(() => undefined);
}

// ───────────── request details (the «تفاصيل الطلب» dialog) ─────────────

export interface DetailRow {
  label: Summary;
  value: string | Summary;
  /** money field (masked for users without finance.view) */
  amount?: number | null;
}

export interface RequestDetails {
  rows: DetailRow[];
  spots?: { label: string; kind: string; price: number | null }[];
  quote?: { billing: string; days: number; amount: number | null; vatPercent: number; vatAmount: number | null; totalWithVat: number | null } | null;
}

const L = (ar: string, en: string): Summary => ({ ar, en });
const KIND: Record<string, Summary> = { INCLUDED: L('ضمن عقد المكتب', 'Included with office'), PAID: L('مدفوع', 'Paid'), FREE: L('غير مدفوع', 'Free') };

/** Everything the approver needs to judge the request, in plain words (both languages). */
export async function describeDetails(permission: PermissionKey, params: Bag, body: Bag): Promise<RequestDetails> {
  const rows: DetailRow[] = [];
  const out: RequestDetails = { rows };
  const push = (label: Summary, value: unknown) => {
    if (value === undefined || value === null || value === '') return;
    rows.push({ label, value: typeof value === 'object' && value && 'ar' in value ? (value as Summary) : String(value) });
  };
  try {
    if (permission.startsWith('contracts.') && params.id) {
      const c = await prisma.contract.findUnique({ where: { id: String(params.id) }, select: { number: true, startDate: true, endDate: true, tenant: { select: { nameAr: true, nameEn: true } } } });
      if (c) {
        push(L('العقد', 'Contract'), c.number);
        push(L('المستأجر', 'Tenant'), { ar: c.tenant.nameAr, en: c.tenant.nameEn ?? c.tenant.nameAr });
        push(L('المدة الحالية', 'Current period'), `${c.startDate.toISOString().slice(0, 10)} → ${c.endDate.toISOString().slice(0, 10)}`);
      }
    }
    if (permission === 'contracts.create' || permission === 'contracts.renew' || permission === 'contracts.update') {
      if (body.tenantId) {
        const t = await prisma.tenant.findUnique({ where: { id: String(body.tenantId) }, select: { nameAr: true, nameEn: true, code: true, isExternal: true } });
        if (t) {
          push(L('المستأجر', 'Tenant'), { ar: `${t.nameAr}${t.code ? ` (${t.code})` : ''}`, en: `${t.nameEn ?? t.nameAr}${t.code ? ` (${t.code})` : ''}` });
          push(L('نوع العميل', 'Client type'), t.isExternal ? L('عميل خارجي', 'External client') : L('عميل داخلي', 'Building tenant'));
        }
      }
      if (body.billing === 'DAILY') push(L('نوع العقد', 'Contract type'), L('مواقف الدور الثاني (يومي)', '2nd-floor parking (daily)'));
      if (body.startDate || body.endDate) push(L('المدة المطلوبة', 'Requested period'), `${body.startDate ?? '—'} → ${body.endDate ?? '—'}`);
      if (typeof body.priceIncreasePercent === 'number') push(L('نسبة الزيادة', 'Price increase'), `${body.priceIncreasePercent}%`);
      if (body.ejarNumber) push(L('رقم عقد إيجار', 'Ejar contract no.'), body.ejarNumber);
      if (body.status === 'DRAFT') push(L('الحالة', 'Status'), L('مسودة', 'Draft'));
      if (body.allowBelowMinimum) push(L('أقل من الحد الأدنى', 'Below minimum'), L('نعم', 'Yes'));
      const spots = Array.isArray(body.spots) ? (body.spots as { spotId: string; kind?: string; annualPrice?: number }[]) : [];
      if (spots.length) {
        const db = await prisma.spot.findMany({ where: { id: { in: spots.map((s) => s.spotId) } }, select: { id: true, label: true, floor: { select: { code: true } } } });
        out.spots = spots.map((s) => {
          const d = db.find((x) => x.id === s.spotId);
          return { label: d ? `${d.floor.code}-${d.label}` : '—', kind: s.kind ?? 'PAID', price: s.annualPrice ?? null };
        });
      }
      const allocs = Array.isArray(body.allocations) ? (body.allocations as { floorCode: string; quantity: number; kind?: string }[]) : [];
      allocs.forEach((a) => push(L('مواقف بدون أرقام', 'Unnumbered spots'), { ar: `${a.floorCode} × ${a.quantity} — ${KIND[a.kind ?? 'PAID']?.ar ?? ''}`, en: `${a.floorCode} × ${a.quantity} — ${KIND[a.kind ?? 'PAID']?.en ?? ''}` }));
      if (permission === 'contracts.create') {
        const { quoteContract } = await import('../modules/contracts.service');
        const q = await quoteContract(body as never);
        if (q) out.quote = { billing: q.billing, days: q.days, amount: q.amount, vatPercent: q.vatPercent, vatAmount: q.vatAmount, totalWithVat: q.totalWithVat };
      }
    }
    if (permission === 'contracts.terminate') {
      push(L('تاريخ الإلغاء', 'Cancellation date'), body.date ?? L('اليوم', 'Today'));
      push(L('السبب', 'Reason'), body.reason);
    }
    if ((permission === 'contracts.delete' || permission === 'tenants.delete') && Array.isArray(body.ids)) {
      const ids = body.ids.map(String);
      const names =
        permission === 'contracts.delete'
          ? (await prisma.contract.findMany({ where: { id: { in: ids } }, select: { number: true, tenant: { select: { nameAr: true } } } })).map((c) => `${c.number} — ${c.tenant.nameAr}`)
          : (await prisma.tenant.findMany({ where: { id: { in: ids } }, select: { nameAr: true } })).map((t) => t.nameAr);
      push(L('العناصر', 'Items'), names.join('، '));
      push(L('السبب', 'Reason'), body.reason);
    }
    if (permission === 'tenants.create' || permission === 'tenants.update') {
      if (permission === 'tenants.update' && params.id) {
        const t = await prisma.tenant.findUnique({ where: { id: String(params.id) }, select: { nameAr: true } });
        push(L('المستأجر', 'Tenant'), t?.nameAr);
      }
      push(L('الاسم (عربي)', 'Name (Arabic)'), body.nameAr);
      push(L('الاسم (إنجليزي)', 'Name (English)'), body.nameEn);
      push(L('الاسم المختصر', 'Short name'), body.code);
      if (body.isExternal) push(L('نوع العميل', 'Client type'), L('عميل خارجي', 'External client'));
      push(L('الوحدات المكتبية', 'Office units'), body.officeUnits);
      push(L('البريد الإلكتروني', 'Email'), body.email);
      push(L('الجوال', 'Mobile'), body.phone);
      push(L('الحد الأدنى للأماكن', 'Minimum spots'), body.minSpots);
      push(L('ملاحظات', 'Notes'), body.notes);
      // contact edits
      push(L('جهة الاتصال', 'Contact'), body.name);
      push(L('المنصب', 'Position'), body.position);
    }
    if (permission === 'spots.edit') {
      push(L('رقم المكان', 'Spot number'), body.label);
      if (typeof body.designation === 'string') push(L('التصنيف', 'Designation'), DESIGNATION[body.designation] ?? body.designation);
      push(L('السبب', 'Reason'), body.statusReason);
      if (Array.isArray(body.items)) push(L('عدد الأماكن', 'Spots'), body.items.length);
    }
    push(L('ملاحظات', 'Notes'), body.notes);
  } catch (err) {
    logger.warn({ err }, 'approval details failed');
  }
  // de-duplicate (tenant/notes may be pushed twice)
  const seen = new Set<string>();
  out.rows = rows.filter((r) => {
    const k = `${r.label.en}|${typeof r.value === 'string' ? r.value : r.value.en}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return out;
}
