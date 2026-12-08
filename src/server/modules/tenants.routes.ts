import { Role, TenantStatus, ContractStatus, type Prisma } from '@prisma/client';
import { z } from '../lib/zod';
import { prisma } from '../lib/prisma';
import { createRouter, route, IdParams, Pagination, paginate } from '../lib/route';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { can } from '../lib/permissions';
import { audit } from '../lib/audit';
import { isoDate, today, daysBetween } from '../lib/dates';

export const tenantsRouter = createRouter();
const BASE = '/api/tenants';
const WRITE = [Role.ADMIN, Role.OWNER, Role.STAFF];

const optEmail = z.string().email().nullable().optional().or(z.literal('').transform(() => null));

const ContactInput = z
  .object({
    name: z.string().min(2),
    position: z.string().nullable().optional(),
    email: optEmail,
    phone: z.string().max(30).nullable().optional(),
    whatsapp: z.string().max(30).nullable().optional(),
    isPrimary: z.boolean().default(false),
    receiveReminders: z.boolean().default(true),
  })
  .openapi('TenantContactInput');

/**
 * Tenant form (client feedback 26/11):
 *  nameAr = name as written in the contract (required) · nameEn = optional
 *  code   = short name (required)
 *  email / phone = the authorised representative of the company (required)
 *  crNumber is no longer asked for (kept in the database for older records)
 */
const TenantInput = z
  .object({
    nameAr: z.string().trim().min(2),
    nameEn: z.string().nullable().optional(),
    // short name: required for building tenants, optional for external clients (عميل خارجي)
    code: z.string().trim().max(30).nullable().optional().transform((v) => (v === undefined ? undefined : v ? v.toUpperCase() : null)),
    /** عميل خارجي — not a building tenant: books the visitor floor (2F) by the day */
    isExternal: z.boolean().default(false),
    officeUnits: z.string().nullable().optional(),
    email: z.string().trim().email(),
    phone: z.string().trim().min(5).max(30),
    crNumber: z.string().max(30).nullable().optional(),
    minSpots: z.number().int().min(1).max(100).default(2),
    status: z.nativeEnum(TenantStatus).default(TenantStatus.ACTIVE),
    notes: z.string().nullable().optional(),
    contacts: z.array(ContactInput).optional(),
  })
  .openapi('TenantInput');
const requireCode = (b: { code?: string | null; isExternal?: boolean }) => {
  if (!b.isExternal && !b.code) throw badRequest('Enter the short name', undefined, 'CODE_REQUIRED');
};

route(
  tenantsRouter, BASE,
  {
    method: 'get', path: '/', tag: 'Tenants', summary: 'List tenants with active spot counts',
    query: Pagination.extend({ status: z.nativeEnum(TenantStatus).optional(), archived: z.enum(['true', 'false']).default('false') }),
  },
  async ({ query }) => {
    const where: Prisma.TenantWhereInput = {
      archivedAt: query.archived === 'true' ? { not: null } : null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? { OR: [{ nameAr: { contains: query.q, mode: 'insensitive' } }, { nameEn: { contains: query.q, mode: 'insensitive' } }, { code: { contains: query.q, mode: 'insensitive' } }, { officeUnits: { contains: query.q } }] }
        : {}),
    };
    const [total, rows] = await Promise.all([
      prisma.tenant.count({ where }),
      prisma.tenant.findMany({
        where, orderBy: { nameAr: 'asc' }, ...paginate(query.page, query.pageSize),
        include: {
          contacts: { where: { isPrimary: true }, take: 1 },
          contracts: {
            where: { status: ContractStatus.ACTIVE, archivedAt: null },
            select: { id: true, number: true, endDate: true, needsReview: true, _count: { select: { spots: true } }, allocations: { select: { quantity: true } } },
          },
        },
      }),
    ]);
    const now = today();
    return {
      total, page: query.page, pageSize: query.pageSize,
      items: rows.map(({ contracts, contacts, ...t }) => {
        const numbered = contracts.reduce((a, c) => a + c._count.spots, 0);
        const unnumbered = contracts.reduce((a, c) => a + c.allocations.reduce((x, y) => x + y.quantity, 0), 0);
        const nextEnd = contracts.map((c) => c.endDate).sort((a, b) => a.getTime() - b.getTime())[0];
        return {
          ...t,
          primaryContact: contacts[0] ?? null,
          activeContracts: contracts.length,
          spotCount: numbered + unnumbered,
          numberedSpots: numbered,
          unnumberedSpots: unnumbered,
          belowMinimum: numbered + unnumbered < t.minSpots,
          needsReview: contracts.some((c) => c.needsReview),
          nextExpiry: nextEnd ? isoDate(nextEnd) : null,
          daysToExpiry: nextEnd ? daysBetween(now, nextEnd) : null,
        };
      }),
    };
  },
);

route(tenantsRouter, BASE, { method: 'get', path: '/:id', tag: 'Tenants', summary: 'Tenant details incl. contacts, contracts, spots, units', params: IdParams }, async ({ params }) => {
  const t = await prisma.tenant.findUnique({
    where: { id: params.id },
    include: {
      contacts: { orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }] },
      units: true,
      contracts: {
        where: { archivedAt: null },
        orderBy: { startDate: 'desc' },
        include: {
          spots: { include: { spot: { select: { id: true, label: true, type: true, floor: { select: { code: true, nameAr: true, nameEn: true } } } } } },
          allocations: { include: { floor: { select: { code: true, nameAr: true, nameEn: true } } } },
        },
      },
    },
  });
  if (!t) throw notFound('Tenant');
  return t;
});

route(tenantsRouter, BASE, { method: 'post', path: '/', tag: 'Tenants', summary: 'Create tenant (office)', auth: WRITE, permission: 'tenants.create', body: TenantInput }, async ({ body, user }) => {
  requireCode(body);
  const { contacts, ...data } = body;
  const t = await prisma.tenant.create({ data: { ...data, contacts: contacts?.length ? { create: contacts } : undefined }, include: { contacts: true } });
  await audit(user.id, 'CREATE', 'Tenant', t.id, { nameAr: t.nameAr });
  return t;
});

route(tenantsRouter, BASE, { method: 'patch', path: '/:id', tag: 'Tenants', summary: 'Update tenant', auth: WRITE, permission: 'tenants.update', params: IdParams, body: TenantInput.omit({ contacts: true }).partial() }, async ({ params, body, user }) => {
  if (body.code === null) {
    const cur = await prisma.tenant.findUnique({ where: { id: params.id }, select: { isExternal: true } });
    requireCode({ code: null, isExternal: body.isExternal ?? cur?.isExternal });
  }
  const t = await prisma.tenant.update({ where: { id: params.id }, data: body });
  await audit(user.id, 'UPDATE', 'Tenant', t.id, body);
  return t;
});

const ArchiveInput = z.object({ ids: z.array(z.string()).min(1).max(500), reason: z.string().trim().min(2).max(500) });

/**
 * Soft delete: the tenant leaves the active list; tenant, contracts, contacts and history stay in the archive.
 * A tenant with a running (active / draft) contract cannot be archived — cancel or archive the contract first.
 */
async function archiveTenants(ids: string[], reason: string, userId: string) {
  const tenants = await prisma.tenant.findMany({
    where: { id: { in: ids }, archivedAt: null },
    select: { id: true, nameAr: true, contracts: { where: { status: { in: [ContractStatus.ACTIVE, ContractStatus.DRAFT] }, archivedAt: null }, select: { number: true } } },
  });
  const blocked = tenants.filter((t) => t.contracts.length);
  if (blocked.length)
    throw conflict(
      'Cancel or delete the running contracts of these tenants first',
      blocked.map((t) => ({ tenant: t.nameAr, contracts: t.contracts.map((c) => c.number) })),
      'TENANT_HAS_ACTIVE_CONTRACTS',
    );
  await prisma.tenant.updateMany({ where: { id: { in: tenants.map((t) => t.id) } }, data: { archivedAt: new Date(), archivedById: userId, archiveReason: reason, status: TenantStatus.INACTIVE } });
  await audit(userId, 'ARCHIVE', 'Tenant', null, { ids: tenants.map((t) => t.id), names: tenants.map((t) => t.nameAr), reason });
  return { archived: tenants.length };
}

route(
  tenantsRouter, BASE,
  { method: 'post', path: '/archive', tag: 'Tenants', summary: 'Delete (archive) one or more tenants — kept in the archive for history', permission: 'tenants.delete', body: ArchiveInput, status: 200 },
  async ({ body, user }) => archiveTenants(body.ids, body.reason, user.id),
);

route(
  tenantsRouter, BASE,
  { method: 'delete', path: '/:id', tag: 'Tenants', summary: 'Delete (archive) a tenant', permission: 'tenants.delete', params: IdParams, query: z.object({ reason: z.string().optional() }) },
  async ({ params, query, user }) => {
    await archiveTenants([params.id], query.reason || 'deleted', user.id);
    return undefined;
  },
);

route(tenantsRouter, BASE, { method: 'post', path: '/:id/restore', tag: 'Tenants', summary: 'Restore an archived tenant', params: IdParams, status: 200 }, async ({ params, user }) => {
  if (!(await can(user, 'tenants.delete'))) throw forbidden();
  const t = await prisma.tenant.findUnique({ where: { id: params.id } });
  if (!t) throw notFound('Tenant');
  if (!t.archivedAt) throw badRequest('Tenant is not archived');
  const r = await prisma.tenant.update({ where: { id: params.id }, data: { archivedAt: null, archivedById: null, archiveReason: null, status: TenantStatus.ACTIVE } });
  await audit(user.id, 'RESTORE', 'Tenant', params.id, { nameAr: t.nameAr });
  return r;
});

// ── contacts ──
const ContactParams = z.object({ id: z.string(), contactId: z.string() });

route(tenantsRouter, BASE, { method: 'post', path: '/:id/contacts', tag: 'Tenants', summary: 'Add contact', auth: WRITE, permission: 'tenants.update', params: IdParams, body: ContactInput }, async ({ params, body, user }) => {
  if (body.isPrimary) await prisma.tenantContact.updateMany({ where: { tenantId: params.id }, data: { isPrimary: false } });
  const c = await prisma.tenantContact.create({ data: { ...body, tenantId: params.id } });
  await audit(user.id, 'CREATE', 'TenantContact', c.id, body);
  return c;
});

route(tenantsRouter, BASE, { method: 'patch', path: '/:id/contacts/:contactId', tag: 'Tenants', summary: 'Update contact', auth: WRITE, permission: 'tenants.update', params: ContactParams, body: ContactInput.partial() }, async ({ params, body, user }) => {
  if (body.isPrimary) await prisma.tenantContact.updateMany({ where: { tenantId: params.id }, data: { isPrimary: false } });
  const c = await prisma.tenantContact.update({ where: { id: params.contactId, tenantId: params.id }, data: body });
  await audit(user.id, 'UPDATE', 'TenantContact', c.id, body);
  return c;
});

route(tenantsRouter, BASE, { method: 'delete', path: '/:id/contacts/:contactId', tag: 'Tenants', summary: 'Delete contact', auth: WRITE, permission: 'tenants.update', params: ContactParams }, async ({ params, user }) => {
  await prisma.tenantContact.delete({ where: { id: params.contactId, tenantId: params.id } });
  await audit(user.id, 'DELETE', 'TenantContact', params.contactId);
  return undefined;
});
