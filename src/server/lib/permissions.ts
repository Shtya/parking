import { Role } from '@prisma/client';
import { prisma } from './prisma';

/**
 * Permission catalog.
 *  - Action permissions guard API routes; admins configure per user: allowed? · requires approval? · who approves.
 *  - Read permissions (finance / attachments) control what a user may SEE; they never need approval.
 * Users without a custom row get the role default below. ADMIN is never restricted.
 */
export const ACTION_PERMISSIONS = [
  'contracts.create',
  'contracts.update',
  'contracts.renew',
  'contracts.terminate',
  'contracts.delete',
  'tenants.create',
  'tenants.update',
  'tenants.delete',
  'spots.edit',
  'imports.commit',
  'settings.update',
] as const;

export const READ_PERMISSIONS = ['finance.view', 'attachments.view', 'attachments.download'] as const;

export const PERMISSIONS = [...ACTION_PERMISSIONS, ...READ_PERMISSIONS] as const;

export type PermissionKey = (typeof PERMISSIONS)[number];
export type ReadPermission = (typeof READ_PERMISSIONS)[number];

export const isReadPermission = (p: string): p is ReadPermission => (READ_PERMISSIONS as readonly string[]).includes(p);

const ALL = Object.fromEntries(PERMISSIONS.map((p) => [p, true])) as Record<PermissionKey, boolean>;

/** Role defaults (match the behaviour before per-user permissions existed). */
export const ROLE_DEFAULTS: Record<Role, Record<PermissionKey, boolean>> = {
  ADMIN: ALL,
  OWNER: ALL,
  STAFF: {
    ...ALL,
    'contracts.terminate': false,
    'contracts.delete': false,
    'tenants.delete': false,
    'settings.update': false,
  },
};

/**
 * Department templates offered when an admin creates a user. They only pre-fill the
 * permission rows; the admin can change any of them afterwards.
 */
export const DEPARTMENTS = ['LEASING', 'FINANCE', 'MANAGEMENT', 'SECURITY'] as const;
export type Department = (typeof DEPARTMENTS)[number];

export const DEPARTMENT_TEMPLATES: Record<Department, { role: Role; allow: PermissionKey[] }> = {
  // إدارة التأجير: day-to-day contracts & tenants, sees money and Ejar copies
  LEASING: {
    role: Role.STAFF,
    allow: ['contracts.create', 'contracts.update', 'contracts.renew', 'tenants.create', 'tenants.update', 'spots.edit', 'imports.commit', 'finance.view', 'attachments.view', 'attachments.download'],
  },
  // الإدارة المالية: reads everything financial, changes nothing operational
  FINANCE: { role: Role.STAFF, allow: ['finance.view', 'attachments.view', 'attachments.download'] },
  // الإدارة العليا (مدير المشروع / المدير العام / مدير المنطقة): everything
  MANAGEMENT: { role: Role.OWNER, allow: [...PERMISSIONS] },
  // الأمن والسلامة / غرفة التحكم / الكاميرات: occupancy only — no money, no files, may mark spot states
  SECURITY: { role: Role.STAFF, allow: ['spots.edit'] },
};

export interface PermissionDecision {
  permission: PermissionKey;
  allowed: boolean;
  requiresApproval: boolean;
  approverId: string | null;
  /** approval chain, in order (approverId = the first one) */
  approverIds: string[];
  source: 'role' | 'custom';
}

/** Chain stored on a permission row; rows saved before chains existed only have approverId. */
const chainOf = (row: { approverId: string | null; approverIds: string[] }) => (row.approverIds.length ? row.approverIds : row.approverId ? [row.approverId] : []);

export function isPermission(v: string): v is PermissionKey {
  return (PERMISSIONS as readonly string[]).includes(v);
}

export async function resolvePermission(user: { id: string; role: Role }, permission: PermissionKey): Promise<PermissionDecision> {
  if (user.role === Role.ADMIN) return { permission, allowed: true, requiresApproval: false, approverId: null, approverIds: [], source: 'role' };
  const row = await prisma.userPermission.findUnique({ where: { userId_permission: { userId: user.id, permission } } });
  if (!row) return { permission, allowed: ROLE_DEFAULTS[user.role][permission], requiresApproval: false, approverId: null, approverIds: [], source: 'role' };
  return {
    permission,
    allowed: row.allowed,
    // read permissions never go through approval; an approval rule without an approver falls back to any admin (caller)
    requiresApproval: row.allowed && row.requiresApproval && !isReadPermission(permission),
    approverId: row.approverId,
    approverIds: chainOf(row),
    source: 'custom',
  };
}

/** True when the user may see / do this (ignores approval — use for read permissions). */
export async function can(user: { id: string; role: Role }, permission: PermissionKey) {
  return (await resolvePermission(user, permission)).allowed;
}

/** Effective permission table for one user (role defaults merged with custom rows). */
export async function effectivePermissions(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, role: true } });
  const rows = await prisma.userPermission.findMany({ where: { userId }, include: { approver: { select: { id: true, name: true, email: true } } } });
  const chainUsers = await prisma.user.findMany({ where: { id: { in: rows.flatMap((r) => chainOf(r)) } }, select: { id: true, name: true, email: true } });
  return PERMISSIONS.map((permission) => {
    const row = rows.find((r) => r.permission === permission);
    const read = isReadPermission(permission);
    const none = { approverId: null, approverIds: [] as string[], approver: null, approvers: [] as { id: string; name: string; email: string }[] };
    if (user.role === Role.ADMIN) return { permission, read, allowed: true, requiresApproval: false, ...none, source: 'role' as const, locked: true };
    if (!row) return { permission, read, allowed: ROLE_DEFAULTS[user.role][permission], requiresApproval: false, ...none, source: 'role' as const, locked: false };
    const needs = row.allowed && row.requiresApproval && !read;
    const ids = needs ? chainOf(row) : [];
    return {
      permission, read, allowed: row.allowed, requiresApproval: needs, approverId: ids[0] ?? null, approverIds: ids, approver: needs ? row.approver : null,
      approvers: ids.map((id) => chainUsers.find((u) => u.id === id)).filter((u): u is NonNullable<typeof u> => !!u),
      source: 'custom' as const, locked: false,
    };
  });
}

/** Rows to store for a department template (only what differs from the role default). */
export function templateRows(department: Department) {
  const t = DEPARTMENT_TEMPLATES[department];
  return PERMISSIONS.map((permission) => ({ permission, allowed: t.allow.includes(permission) })).filter((r) => r.allowed !== ROLE_DEFAULTS[t.role][r.permission]);
}
