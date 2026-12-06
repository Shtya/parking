import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from './prisma';
import { logger } from './logger';

/**
 * Writes an audit row. Inside a transaction pass its client (`tx`): the production pool is small, and a
 * second connection requested from inside a transaction waits for that same transaction → time-out.
 */
export async function audit(userId: string | undefined, action: string, entity: string, entityId?: string | null, data?: unknown, db: Pick<PrismaClient, 'auditLog'> | Prisma.TransactionClient = prisma) {
  try {
    await db.auditLog.create({ data: { userId, action, entity, entityId: entityId ?? undefined, data: (data ?? undefined) as Prisma.InputJsonValue } });
  } catch (err) {
    logger.warn({ err }, 'audit log failed');
  }
}
