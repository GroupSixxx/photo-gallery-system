import type { Prisma } from '@prisma/client';

/**
 * A Prisma client or interactive-transaction client. PrismaClient is
 * structurally assignable to TransactionClient, so repositories can accept
 * either and participate in caller-owned transactions.
 */
export type DbClient = Prisma.TransactionClient;
