import { PrismaClient } from '@prisma/client';
import { config } from '../config';

/**
 * Shared PrismaClient for the Album Service.
 *
 * Cached on globalThis in non-production environments so `tsx watch` reloads
 * do not open a new connection pool on every file change.
 */
const globalForPrisma = globalThis as unknown as { albumPrisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.albumPrisma ??
  new PrismaClient({
    log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (config.NODE_ENV !== 'production') {
  globalForPrisma.albumPrisma = prisma;
}
