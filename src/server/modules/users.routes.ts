import bcrypt from 'bcryptjs';
import { Role } from '@prisma/client';
import { z } from '../lib/zod';
import { prisma } from '../lib/prisma';
import { createRouter, route, IdParams } from '../lib/route';
import { badRequest, notFound } from '../lib/errors';
import { DEPARTMENTS, DEPARTMENT_TEMPLATES, PERMISSIONS, ROLE_DEFAULTS, effectivePermissions, isReadPermission, templateRows } from '../lib/permissions';
import { audit } from '../lib/audit';
import { StrongPassword } from '../lib/password';

export const usersRouter = createRouter();
const BASE = '/api/users';

const select = { id: true, email: true, name: true, phone: true, role: true, department: true, locale: true, isActive: true, receiveReminders: true, mustChangePassword: true, lastLoginAt: true, createdAt: true };

route(usersRouter, BASE, { method: 'get', path: '/', tag: 'Users', summary: 'List users', auth: [Role.ADMIN] }, async () =>
  prisma.user.findMany({ select, orderBy: { createdAt: 'asc' } }),
);

const UserInput = z.object({
  email: z.string().email().toLowerCase(),
  name: z.string().min(2),
  phone: z.string().max(30).nullable().optional(),
  role: z.nativeEnum(Role),
  locale: z.enum(['ar', 'en']).default('ar'),
  password: StrongPassword,
  receiveReminders: z.boolean().default(true),
  /** department template: pre-fills role + permissions (admin can change them afterwards) */
  department: z.enum(DEPARTMENTS).nullable().optional(),
});

route(usersRouter, BASE, { method: 'post', path: '/', tag: 'Users', summary: 'Create user', auth: [Role.ADMIN], body: UserInput.openapi('UserInput') }, async ({ body, user }) => {
  const { password, ...rest } = body;
  const role = body.department ? DEPARTMENT_TEMPLATES[body.department].role : body.role;
  const created = await prisma.user.create({
    data: {
      // the admin chose this password: the user replaces it at first sign-in
      ...rest, role, passwordHash: await bcrypt.hash(password, 10), mustChangePassword: true,
      ...(body.department && role !== Role.ADMIN ? { permissions: { create: templateRows(body.department) } } : {}),
    },
    select,
  });
  await audit(user.id, 'CREATE', 'User', created.id, { email: created.email, role: created.role, department: created.department });
  return created;
});

route(
  usersRouter, BASE,
  {
    method: 'patch', path: '/:id', tag: 'Users', summary: 'Update user (role, status, password reset)', auth: [Role.ADMIN], params: IdParams,
    body: UserInput.partial().extend({ isActive: z.boolean().optional() }),
  },
  async ({ params, body, user }) => {
    if (params.id === user.id && (body.isActive === false || (body.role && body.role !== Role.ADMIN))) throw badRequest('You cannot deactivate or demote yourself');
    const { password, ...rest } = body;
    const data: Record<string, unknown> = { ...rest };
    if (password) {
      data.passwordHash = await bcrypt.hash(password, 10);
      // a password set by an admin is temporary (unless the admin resets their own)
      data.mustChangePassword = params.id !== user.id;
    }
    const updated = await prisma.user.update({ where: { id: params.id }, data, select });
    if (body.isActive === false) await prisma.refreshToken.updateMany({ where: { userId: params.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(user.id, 'UPDATE', 'User', params.id, { ...rest, passwordChanged: Boolean(password) });
    return updated;
  },
);

route(usersRouter, BASE, { method: 'delete', path: '/:id', tag: 'Users', summary: 'Delete user (past actions stay in the audit log)', auth: [Role.ADMIN], params: IdParams }, async ({ params, user }) => {
  if (params.id === user.id) throw badRequest('You cannot delete yourself');
  const target = await prisma.user.findUnique({ where: { id: params.id }, select: { id: true, name: true, email: true, role: true, isActive: true } });
  if (!target) throw notFound('User');
  if (target.role === Role.ADMIN && target.isActive && (await prisma.user.count({ where: { role: Role.ADMIN, isActive: true } })) <= 1)
    throw badRequest('This is the last active administrator', undefined, 'LAST_ADMIN');
  // requests waiting for this person's decision go to the admin who deletes them (they would be lost otherwise)
  const waiting = await prisma.approvalRequest.findMany({ where: { approverId: target.id, status: 'PENDING' }, select: { id: true, chain: true, step: true } });
  for (const w of waiting) {
    const chain = w.chain.length ? [...w.chain] : [target.id];
    chain[w.step] = user.id;
    await prisma.approvalRequest.update({ where: { id: w.id }, data: { approverId: user.id, chain } });
  }
  const handedOver = { count: waiting.length };
  // drop them from approval chains of permission rules
  const rules = await prisma.userPermission.findMany({ where: { OR: [{ approverId: target.id }, { approverIds: { has: target.id } }] } });
  for (const rule of rules) {
    const ids = (rule.approverIds.length ? rule.approverIds : rule.approverId ? [rule.approverId] : []).filter((id) => id !== target.id);
    await prisma.userPermission.update({ where: { id: rule.id }, data: { approverIds: ids, approverId: ids[0] ?? null, requiresApproval: rule.requiresApproval && ids.length > 0 } });
  }
  await prisma.user.delete({ where: { id: target.id } });
  await audit(user.id, 'DELETE', 'User', target.id, { name: target.name, email: target.email, role: target.role, approvalsHandedOver: handedOver.count });
  return undefined;
});

// ── per-user permissions (allowed · requires approval · approver) ──

const PermissionRow = z.object({
  permission: z.enum(PERMISSIONS),
  allowed: z.boolean(),
  requiresApproval: z.boolean().default(false),
  /** single approver (older clients) */
  approverId: z.string().nullable().optional(),
  /** approval chain, in order: approver 1 → approver 2 → … then the action runs */
  approverIds: z.array(z.string()).max(5).optional(),
});

route(usersRouter, BASE, { method: 'get', path: '/:id/permissions', tag: 'Users', summary: "User's effective permissions (role defaults + custom rules)", auth: [Role.ADMIN], params: IdParams }, async ({ params }) => {
  const target = await prisma.user.findUnique({ where: { id: params.id }, select: { id: true } });
  if (!target) throw notFound('User');
  return effectivePermissions(params.id);
});

route(
  usersRouter, BASE,
  {
    method: 'put', path: '/:id/permissions', tag: 'Users', auth: [Role.ADMIN], params: IdParams,
    summary: 'Replace a user\'s permission rules',
    description: 'Each row sets whether the action is allowed, whether it must be approved first, and which user receives the approval request. Rows equal to the role default (allowed as the role allows, no approval) are stored as "role default".',
    body: z.object({ permissions: z.array(PermissionRow) }),
  },
  async ({ params, body, user }) => {
    const target = await prisma.user.findUnique({ where: { id: params.id }, select: { id: true, role: true } });
    if (!target) throw notFound('User');
    if (target.role === Role.ADMIN) throw badRequest('Administrators always have every permission');

    // read permissions (finance / attachments) never go through approval
    body.permissions.forEach((r) => {
      if (isReadPermission(r.permission)) {
        r.requiresApproval = false;
        r.approverId = null;
        r.approverIds = [];
      }
      // one list, in order, no blanks / repeats
      r.approverIds = [...new Set((r.approverIds ?? (r.approverId ? [r.approverId] : [])).filter(Boolean))];
      r.approverId = r.approverIds[0] ?? null;
    });
    const needing = body.permissions.filter((r) => r.allowed && r.requiresApproval);
    if (needing.some((r) => !r.approverIds!.length)) throw badRequest('Choose who approves each permission that requires approval', undefined, 'APPROVER_REQUIRED');
    const approverIds = [...new Set(needing.flatMap((r) => r.approverIds!))];
    if (approverIds.includes(params.id)) throw badRequest('A user cannot approve their own requests', undefined, 'SELF_APPROVER');
    const approvers = await prisma.user.findMany({ where: { id: { in: approverIds as string[] }, isActive: true }, select: { id: true } });
    if (approvers.length !== approverIds.length) throw badRequest('Approver must be an active user', undefined, 'APPROVER_INACTIVE');

    await prisma.$transaction(async (tx) => {
      await tx.userPermission.deleteMany({ where: { userId: params.id } });
      const rows = body.permissions.filter((r) => r.allowed !== ROLE_DEFAULTS[target.role][r.permission] || (r.allowed && r.requiresApproval));
      if (rows.length)
        await tx.userPermission.createMany({
          data: rows.map((r) => ({
            userId: params.id, permission: r.permission, allowed: r.allowed,
            requiresApproval: r.allowed && r.requiresApproval, approverId: r.allowed && r.requiresApproval ? r.approverIds![0] : null,
            approverIds: r.allowed && r.requiresApproval ? r.approverIds! : [],
          })),
        });
    });
    await audit(user.id, 'UPDATE', 'UserPermission', params.id, body.permissions);
    return effectivePermissions(params.id);
  },
);

route(usersRouter, BASE, { method: 'get', path: '/departments', tag: 'Users', summary: 'Department permission templates', auth: [Role.ADMIN] }, async () =>
  DEPARTMENTS.map((d) => ({ department: d, role: DEPARTMENT_TEMPLATES[d].role, allow: DEPARTMENT_TEMPLATES[d].allow })),
);
