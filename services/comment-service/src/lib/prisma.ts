import { PrismaClient } from '@prisma/client';
import { config } from '../config';

/**
 * Shared PrismaClient for the Comment Service.
 *
 * Cached on globalThis in non-production environments so `tsx watch` reloads
 * do not open a new connection pool on every file change.
 */
const globalForPrisma = globalThis as unknown as { commentPrisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.commentPrisma ??
  new PrismaClient({
    log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (config.NODE_ENV !== 'production') {
  globalForPrisma.commentPrisma = prisma;
}
