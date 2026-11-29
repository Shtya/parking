import { Prisma, Role, SpotType, ContractStatus, SpotDesignation } from '@prisma/client';
import { z } from '../lib/zod';
import { prisma } from '../lib/prisma';
import { createRouter, route, IdParams } from '../lib/route';
import { badRequest, conflict, notFound } from '../lib/errors';
import { audit } from '../lib/audit';
import { isoDate } from '../lib/dates';
import { SPOT_STATUSES, computeSpotStates, summarize } from './spot-status';

export const floorsRouter = createRouter();
export const spotsRouter = createRouter();

const Geometry = z
  .object({
    points: z.array(z.tuple([z.number(), z.number()])).min(3).max(64),
    cx: z.number(),
    cy: z.number(),
  })
  .openapi('SpotGeometry');

// ───────────── Floors ─────────────

route(floorsRouter, '/api/floors', { method: 'get', path: '/', tag: 'Floors', summary: 'List floors with occupancy stats' }, async () => {
  const [floors, states, allocations] = await Promise.all([
    prisma.floor.findMany({ orderBy: { level: 'asc' }, include: { spots: { select: { id: true } } } }),
    computeSpotStates(),
    prisma.contractAllocation.groupBy({ by: ['floorId'], _sum: { quantity: true }, where: { contract: { status: ContractStatus.ACTIVE, archivedAt: null } } }),
  ]);
  return floors.map(({ spots, ...f }) => ({
    ...f,
    stats: summarize(spots.map((s) => states.get(s.id)!).filter(Boolean)),
    allocatedUnnumbered: allocations.find((a) => a.floorId === f.id)?._sum.quantity ?? 0,
  }));
});

const FloorCodeParams = z.object({ code: z.string().min(1).max(10) });

route(
  floorsRouter, '/api/floors',
  { method: 'get', path: '/:code', tag: 'Floors', summary: 'Floor map: spots with geometry and live status', params: FloorCodeParams },
  async ({ params }) => {
    const floor = await prisma.floor.findUnique({ where: { code: params.code.toUpperCase() } });
    if (!floor) throw notFound('Floor');
    const [spots, states, allocations] = await Promise.all([
      prisma.spot.findMany({ where: { floorId: floor.id }, orderBy: [{ number: 'asc' }, { label: 'asc' }] }),
      computeSpotStates({ floorId: floor.id }),
      prisma.contractAllocation.findMany({
        where: { floorId: floor.id, contract: { status: ContractStatus.ACTIVE, archivedAt: null } },
        include: { contract: { select: { id: true, number: true, endDate: true, tenant: { select: { id: true, nameAr: true, nameEn: true, code: true } } } } },
      }),
    ]);
    const list = spots.map((s) => ({
      id: s.id, label: s.label, number: s.number, type: s.type, geometry: s.geometry, geometrySource: s.geometrySource,
      isActive: s.isActive, designation: s.designation, statusReason: s.statusReason, statusChangedAt: s.statusChangedAt, notes: s.notes, ...states.get(s.id)!,
    }));
    return {
      floor,
      stats: summarize(list),
      spots: list,
      allocations: allocations.map((a) => ({ id: a.id, quantity: a.quantity, kind: a.kind, contract: { ...a.contract, endDate: isoDate(a.contract.endDate) } })),
    };
  },
);

route(
  floorsRouter, '/api/floors',
  {
    method: 'patch', path: '/:code', tag: 'Floors', summary: 'Update floor metadata', permission: 'settings.update', params: FloorCodeParams,
    body: z.object({ nameAr: z.string().min(1), nameEn: z.string().min(1), officialCapacity: z.number().int().min(0).nullable(), notes: z.string().nullable() }).partial(),
  },
  async ({ params, body, user }) => {
    const f = await prisma.floor.update({ where: { code: params.code.toUpperCase() }, data: body });
    await audit(user.id, 'UPDATE', 'Floor', f.id, body);
    return f;
  },
);

// ───────────── Spots ─────────────

route(
  spotsRouter, '/api/spots',
  {
    method: 'get', path: '/', tag: 'Spots', summary: 'Search spots (filter by floor, status, tenant)',
    query: z.object({
      floor: z.string().optional(),
      status: z.enum([...SPOT_STATUSES, 'RENTED']).optional(),
      type: z.nativeEnum(SpotType).optional(),
      tenantId: z.string().optional(),
      q: z.string().optional(),
    }),
  },
  async ({ query }) => {
    const where = {
      ...(query.floor ? { floor: { code: query.floor.toUpperCase() } } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.q ? { label: { contains: query.q, mode: 'insensitive' as const } } : {}),
    };
    const [spots, states] = await Promise.all([
      prisma.spot.findMany({ where, include: { floor: { select: { code: true, nameAr: true, nameEn: true, level: true } } }, orderBy: [{ floor: { level: 'asc' } }, { number: 'asc' }, { label: 'asc' }] }),
      computeSpotStates(where),
    ]);
    return spots
      .map(({ geometry, ...s }) => ({ ...s, hasGeometry: Boolean(geometry), ...states.get(s.id)! }))
      .filter((s) => (!query.status || s.status === query.status || (query.status === 'RENTED' && s.status.startsWith('RENTED_'))) && (!query.tenantId || s.tenant?.id === query.tenantId));
  },
);

route(spotsRouter, '/api/spots', { method: 'get', path: '/:id', tag: 'Spots', summary: 'Spot details with full contract history', params: IdParams }, async ({ params }) => {
  const spot = await prisma.spot.findUnique({
    where: { id: params.id },
    include: {
      floor: { select: { code: true, nameAr: true, nameEn: true } },
      contractSpots: {
        include: { contract: { include: { tenant: { select: { id: true, nameAr: true, nameEn: true, code: true } } } } },
        orderBy: { contract: { startDate: 'desc' } },
      },
    },
  });
  if (!spot) throw notFound('Spot');
  // designation changes (out of service / accessible / civil defense) with their reasons
  const designationLog = await prisma.auditLog.findMany({
    where: { entity: 'Spot', entityId: spot.id, action: 'DESIGNATE' },
    orderBy: { createdAt: 'desc' }, take: 20,
    include: { user: { select: { name: true } } },
  });
  const state = (await computeSpotStates({ id: spot.id })).get(spot.id)!;
  const { contractSpots, ...rest } = spot;
  return {
    ...rest,
    ...state,
    designationLog: designationLog.map((l) => ({ at: l.createdAt, by: l.user?.name ?? null, ...(l.data as { designation: SpotDesignation; reason: string | null }) })),
    history: contractSpots.map((cs) => ({
      kind: cs.kind,
      annualPrice: cs.annualPrice,
      contract: { id: cs.contract.id, number: cs.contract.number, status: cs.contract.status, startDate: isoDate(cs.contract.startDate), endDate: isoDate(cs.contract.endDate), terminatedAt: cs.contract.terminatedAt },
      tenant: cs.contract.tenant,
    })),
  };
});

const SpotInput = z.object({
  floorCode: z.string(),
  label: z.string().min(1).max(10),
  type: z.nativeEnum(SpotType).optional(),
  geometry: Geometry.nullable().optional(),
  notes: z.string().nullable().optional(),
});

route(spotsRouter, '/api/spots', { method: 'post', path: '/', tag: 'Spots', summary: 'Create a spot (map editor)', permission: 'spots.edit', body: SpotInput }, async ({ body, user }) => {
  const floor = await prisma.floor.findUnique({ where: { code: body.floorCode.toUpperCase() } });
  if (!floor) throw notFound('Floor');
  const n = parseInt(body.label, 10);
  const spot = await prisma.spot.create({
    data: {
      floorId: floor.id, label: body.label, number: Number.isNaN(n) ? null : n,
      type: body.type ?? (floor.code === '1F' ? SpotType.VIP : floor.code === 'YARD' ? SpotType.OUTSIDE : SpotType.STANDARD),
      geometry: body.geometry ?? undefined, geometrySource: body.geometry ? 'manual' : null, notes: body.notes,
    },
  });
  await audit(user.id, 'CREATE', 'Spot', spot.id, body);
  return spot;
});

route(
  spotsRouter, '/api/spots',
  {
    method: 'patch', path: '/:id', tag: 'Spots', summary: 'Update spot (label, type, geometry, designation + reason)', permission: 'spots.edit', params: IdParams,
    description: 'designation: NONE (rentable) | OUT_OF_SERVICE | ACCESSIBLE (ذوي الاحتياجات) | CIVIL_DEFENSE (آليات الدفاع المدني). A reason is required for anything but NONE. "isActive" is kept for older clients (false = OUT_OF_SERVICE).',
    body: z
      .object({
        label: z.string().min(1).max(10), type: z.nativeEnum(SpotType), geometry: Geometry.nullable(), isActive: z.boolean(), notes: z.string().nullable(),
        designation: z.nativeEnum(SpotDesignation), statusReason: z.string().trim().max(500).nullable(),
      })
      .partial(),
  },
  async ({ params, body, user }) => {
    const { isActive, designation: wanted, statusReason, ...rest } = body;
    const data: Record<string, unknown> = { ...rest };
    const designation = wanted ?? (isActive === undefined ? undefined : isActive ? SpotDesignation.NONE : SpotDesignation.OUT_OF_SERVICE);
    if (designation !== undefined) {
      const reason = statusReason?.trim() || null;
      if (designation !== SpotDesignation.NONE && !reason) throw badRequest('Write the reason / note for this spot status', undefined, 'REASON_REQUIRED');
      if (designation === SpotDesignation.ACCESSIBLE || designation === SpotDesignation.CIVIL_DEFENSE) {
        // reserved spots cannot stay rented: end or move the contract first
        const rented = await prisma.contractSpot.findFirst({
          where: { spotId: params.id, contract: { status: { in: [ContractStatus.ACTIVE, ContractStatus.DRAFT] }, archivedAt: null } },
          select: { contract: { select: { number: true, tenant: { select: { nameAr: true } } } } },
        });
        if (rented) throw conflict(`Spot is rented in ${rented.contract.number} (${rented.contract.tenant.nameAr}) — free it before reserving it`, undefined, 'SPOT_RENTED');
      }
      Object.assign(data, { designation, isActive: designation === SpotDesignation.NONE, statusReason: designation === SpotDesignation.NONE ? null : reason, statusChangedAt: new Date() });
    } else if (statusReason !== undefined) data.statusReason = statusReason;
    if (body.label) {
      const n = parseInt(body.label, 10);
      data.number = Number.isNaN(n) ? null : n;
    }
    if (body.geometry !== undefined) {
      data.geometry = body.geometry ?? Prisma.DbNull;
      data.geometrySource = body.geometry ? 'manual' : null;
    }
    const spot = await prisma.spot.update({ where: { id: params.id }, data });
    if (designation !== undefined) await audit(user.id, 'DESIGNATE', 'Spot', spot.id, { designation: spot.designation, reason: spot.statusReason });
    else await audit(user.id, 'UPDATE', 'Spot', spot.id, body);
    return spot;
  },
);

route(
  spotsRouter, '/api/spots',
  {
    method: 'put', path: '/geometry/bulk', tag: 'Spots', summary: 'Save many spot geometries at once (map editor)', permission: 'spots.edit',
    body: z.object({ items: z.array(z.object({ id: z.string(), geometry: Geometry.nullable() })).min(1).max(2000) }),
  },
  async ({ body, user }) => {
    await prisma.$transaction(
      body.items.map((i) => prisma.spot.update({ where: { id: i.id }, data: { geometry: i.geometry ?? Prisma.DbNull, geometrySource: i.geometry ? 'manual' : null } })),
    );
    await audit(user.id, 'UPDATE', 'Spot', null, { bulkGeometry: body.items.length });
    return { updated: body.items.length };
  },
);

route(spotsRouter, '/api/spots', { method: 'delete', path: '/:id', tag: 'Spots', summary: 'Delete a spot without contract history', auth: [Role.ADMIN], params: IdParams }, async ({ params, user }) => {
  await prisma.spot.delete({ where: { id: params.id } });
  await audit(user.id, 'DELETE', 'Spot', params.id);
  return undefined;
});
