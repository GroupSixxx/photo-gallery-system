import { PrismaClient } from '@prisma/client';
import { config } from '../config';

/**
 * Shared PrismaClient for the User/Profile Service.
 *
 * Cached on globalThis in non-production environments so `tsx watch` reloads
 * do not open a new connection pool on every file change.
 */
const globalForPrisma = globalThis as unknown as { userPrisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.userPrisma ??
  new PrismaClient({
    log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (config.NODE_ENV !== 'production') {
  globalForPrisma.userPrisma = prisma;
}
