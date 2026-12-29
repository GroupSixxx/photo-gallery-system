import type { AuthUserProjection } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface RegistrationProjectionInput {
  userId: string;
  email: string;
  registeredAt?: Date | null;
}

export interface EmailVerifiedProjectionInput {
  userId: string;
  email: string;
  verifiedAt: Date;
}

/**
 * Read-only Auth projection repository, structured for the Part 2 event
 * consumer. Every method accepts an optional transaction client so the
 * projection change can be committed atomically with the processed-event
 * deduplication row.
 */
export const authUserProjectionRepository = {
  async findByUserId(
    userId: string,
    client: DbClient = prisma,
  ): Promise<AuthUserProjection | null> {
    return client.authUserProjection.findUnique({ where: { userId } });
  },

  /**
   * Apply `auth.user.registered` without resetting verification state that may
   * already exist from an out-of-order `auth.user.email_verified` delivery.
   */
  async upsertFromRegistration(
    input: RegistrationProjectionInput,
    client: DbClient = prisma,
  ): Promise<AuthUserProjection> {
    const registeredAt = input.registeredAt ?? null;

    return client.authUserProjection.upsert({
      where: { userId: input.userId },
      create: {
        userId: input.userId,
        email: input.email,
        emailVerified: false,
        emailVerifiedAt: null,
        registeredAt,
      },
      update: {
        email: input.email,
        ...(registeredAt !== null ? { registeredAt } : {}),
      },
    });
  },

  /**
   * Apply `auth.user.email_verified`. Creates a projection shell if the
   * registration event has not been consumed yet.
   */
  async markEmailVerified(
    input: EmailVerifiedProjectionInput,
    client: DbClient = prisma,
  ): Promise<AuthUserProjection> {
    return client.authUserProjection.upsert({
      where: { userId: input.userId },
      create: {
        userId: input.userId,
        email: input.email,
        emailVerified: true,
        emailVerifiedAt: input.verifiedAt,
        registeredAt: null,
      },
      update: {
        email: input.email,
        emailVerified: true,
        emailVerifiedAt: input.verifiedAt,
      },
    });
  },
};
