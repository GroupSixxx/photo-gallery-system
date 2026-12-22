import { PrismaClient } from '@prisma/client';
import { config } from '../config';

const globalForPrisma = globalThis as unknown as { sharingPrisma?: PrismaClient };

export const prisma: PrismaClient =
  globalForPrisma.sharingPrisma ??
  new PrismaClient({
    log: config.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

if (config.NODE_ENV !== 'production') {
  globalForPrisma.sharingPrisma = prisma;
}
