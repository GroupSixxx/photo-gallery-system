import type { Prisma, PrismaClient } from '@prisma/client';

/** Either the root PrismaClient or an interactive transaction client. */
export type DbClient = PrismaClient | Prisma.TransactionClient;
