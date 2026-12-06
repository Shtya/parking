import { Prisma, SpotType, ContractStatus, SpotDesignation, FloorKind } from '@prisma/client';
import { z } from '../lib/zod';
import { prisma } from '../lib/prisma';
import { createRouter, route, IdParams } from '../lib/route';
import { AppError, badRequest, conflict, notFound } from '../lib/errors';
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

const PLAN_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
const MAX_PLAN = 4 * 1024 * 1024; // Vercel request limit is 4.5 MB

route(
  floorsRouter, '/api/floors',
  {
    method: 'post', path: '/', tag: 'Floors', summary: 'Add a floor / garage (then upload its plan)', permission: 'settings.update',
    body: z.object({
      code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/, 'Code: 1–6 letters or digits, e.g. B3 or P2'),
      nameAr: z.string().trim().min(2),
      nameEn: z.string().trim().min(2),
      /** where it sits in the building list */
      position: z.enum(['BASEMENT', 'UPPER', 'OUTDOOR']),
      officialCapacity: z.number().int().min(0).nullable().optional(),
    }),
  },
  async ({ body, user }) => {
    if (await prisma.floor.findUnique({ where: { code: body.code } })) throw conflict(`A floor with code ${body.code} already exists`, undefined, 'FLOOR_EXISTS');
    const floors = await prisma.floor.findMany({ select: { level: true, kind: true } });
    const indoor = floors.filter((f) => f.kind === FloorKind.INDOOR).map((f) => f.level);
    const all = floors.map((f) => f.level);
    // basements go below the lowest level, upper floors above the highest indoor one, outdoor areas after everything
    let level = body.position === 'BASEMENT' ? Math.min(0, ...indoor) - 1 : body.position === 'UPPER' ? Math.max(0, ...indoor) + 1 : Math.max(10, ...all) + 1;
    while (all.includes(level)) level += body.position === 'BASEMENT' ? -1 : 1;
    const floor = await prisma.floor.create({
      data: { code: body.code, nameAr: body.nameAr, nameEn: body.nameEn, level, kind: body.position === 'OUTDOOR' ? FloorKind.OUTDOOR : FloorKind.INDOOR, officialCapacity: body.officialCapacity ?? null },
    });
    await audit(user.id, 'CREATE', 'Floor', floor.id, { code: floor.code, nameAr: floor.nameAr });
    return floor;
  },
);

route(
  floorsRouter, '/api/floors',
  {
    method: 'put', path: '/:code/plan', tag: 'Floors', summary: 'Upload / replace the floor plan (PNG, JPG, WebP or SVG, max 4 MB)', permission: 'settings.update', params: FloorCodeParams, upload: 'file', status: 200,
    description: 'Send the image size as ?width=&height= (pixels). Spot positions are kept when the new plan has the same size; otherwise spots are moved off the plan to be placed again.',
    query: z.object({ width: z.coerce.number().int().min(50).max(20000), height: z.coerce.number().int().min(50).max(20000), keepSpots: z.enum(['true', 'false']).default('false') }),
  },
  async ({ req, params, query, user }) => {
    const floor = await prisma.floor.findUnique({ where: { code: params.code.toUpperCase() }, include: { plan: { select: { width: true, height: true } } } });
    if (!floor) throw notFound('Floor');
    const f = req.file!;
    if (f.size > MAX_PLAN) throw new AppError(413, 'UPLOAD_TOO_LARGE', 'The plan is larger than 4 MB — export it smaller (PNG/JPG) or as SVG');
    const head = f.buffer.subarray(0, 12);
    const sniff =
      head[0] === 0x89 && head.toString('latin1', 1, 4) === 'PNG' ? 'image/png'
      : head[0] === 0xff && head[1] === 0xd8 ? 'image/jpeg'
      : head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp'
      : /<svg[\s>]/i.test(f.buffer.subarray(0, 4096).toString('utf8')) ? 'image/svg+xml'
      : null;
    if (!sniff || !PLAN_TYPES.includes(sniff)) throw badRequest('Upload the plan as PNG, JPG, WebP or SVG (export it from AutoCAD). DWG files are converted by the developers.', undefined, 'BAD_PLAN_TYPE');
    const sameSize = floor.plan && floor.plan.width === query.width && floor.plan.height === query.height;
    await prisma.$transaction(async (tx) => {
      await tx.floorPlan.upsert({
        where: { floorId: floor.id },
        create: { floorId: floor.id, data: new Uint8Array(f.buffer), mimeType: sniff, fileName: f.originalname || 'plan', width: query.width, height: query.height },
        update: { data: new Uint8Array(f.buffer), mimeType: sniff, fileName: f.originalname || 'plan', width: query.width, height: query.height },
      });
      await tx.floor.update({
        where: { id: floor.id },
        data: { planKind: 'image', svgPath: `/api/floors/${floor.code}/plan?v=${Date.now()}`, viewBox: [0, 0, query.width, query.height], sourceFile: f.originalname || null },
      });
      // positions belong to the old drawing: unless the new one has the same size (or the user keeps them), take spots off the plan
      if (!sameSize && query.keepSpots !== 'true') await tx.spot.updateMany({ where: { floorId: floor.id }, data: { geometry: Prisma.DbNull, geometrySource: null } });
    });
    await audit(user.id, 'PLAN_UPDATE', 'Floor', floor.id, { file: f.originalname, size: f.size, width: query.width, height: query.height, spotsReset: !sameSize && query.keepSpots !== 'true' });
    return prisma.floor.findUniqueOrThrow({ where: { id: floor.id } });
  },
);

route(floorsRouter, '/api/floors', { method: 'get', path: '/:code/plan', tag: 'Floors', summary: 'Uploaded floor plan image', params: FloorCodeParams }, async ({ params, res }) => {
  const floor = await prisma.floor.findUnique({ where: { code: params.code.toUpperCase() }, select: { plan: true } });
  if (!floor?.plan) throw notFound('Plan');
  res.setHeader('cache-control', 'private, max-age=31536000, immutable'); // the URL carries a version (?v=)
  res.setHeader('x-content-type-options', 'nosniff');
  // an uploaded SVG is only ever shown through <img>/<image>, and this policy blocks scripts even if opened directly
  res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
  res.send(new Uint8Array(floor.plan.data), floor.plan.mimeType);
  return undefined;
});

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
      const current = await prisma.spot.findUnique({ where: { id: params.id }, select: { floorId: true, label: true } });
      if (!current) throw notFound('Spot');
      if (body.label !== current.label && (await prisma.spot.findFirst({ where: { floorId: current.floorId, label: body.label }, select: { id: true } })))
        throw conflict(`Spot number ${body.label} already exists on this floor`, undefined, 'LABEL_TAKEN');
      const n = parseInt(body.label.replace(/^\D+/, ''), 10);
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

route(spotsRouter, '/api/spots', { method: 'delete', path: '/:id', tag: 'Spots', summary: 'Delete a spot (only if it was never used in a contract)', permission: 'spots.edit', params: IdParams }, async ({ params, user }) => {
  const spot = await prisma.spot.findUnique({ where: { id: params.id }, select: { id: true, label: true, floor: { select: { code: true } }, _count: { select: { contractSpots: true } } } });
  if (!spot) throw notFound('Spot');
  if (spot._count.contractSpots)
    throw conflict('This spot appears in contracts — keep it for history and mark it "out of service" instead of deleting it', undefined, 'SPOT_HAS_HISTORY');
  await prisma.spot.delete({ where: { id: spot.id } });
  await audit(user.id, 'DELETE', 'Spot', spot.id, { label: spot.label, floor: spot.floor.code });
  return undefined;
});

// ── add a numbered range (e.g. 1–300) — created off the plan, then placed with the layout editor ──
route(
  spotsRouter, '/api/spots',
  {
    method: 'post', path: '/range', tag: 'Spots', summary: 'Add a numbered range of spots to a floor (unplaced)', permission: 'spots.edit', status: 200,
    body: z.object({ floorCode: z.string(), from: z.number().int().min(0), to: z.number().int().min(0), prefix: z.string().trim().max(4).optional().default('') }).refine((b) => b.to >= b.from && b.to - b.from < 2000, 'Choose at most 2000 numbers, "to" ≥ "from"'),
  },
  async ({ body, user }) => {
    const floor = await prisma.floor.findUnique({ where: { code: body.floorCode.toUpperCase() } });
    if (!floor) throw notFound('Floor');
    const existing = new Set((await prisma.spot.findMany({ where: { floorId: floor.id }, select: { label: true } })).map((x) => x.label));
    const data: Prisma.SpotCreateManyInput[] = [];
    for (let n = body.from; n <= body.to; n++) {
      const label = `${body.prefix}${n}`;
      if (!existing.has(label)) data.push({ floorId: floor.id, label, number: n, type: floor.code === '1F' ? SpotType.VIP : floor.kind === FloorKind.OUTDOOR ? SpotType.OUTSIDE : SpotType.STANDARD });
    }
    if (data.length) await prisma.spot.createMany({ data });
    await audit(user.id, 'CREATE', 'Spot', null, { floor: floor.code, range: `${body.prefix}${body.from}–${body.prefix}${body.to}`, created: data.length });
    return { created: data.length, skipped: body.to - body.from + 1 - data.length };
  },
);
