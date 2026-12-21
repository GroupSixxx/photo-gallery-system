import type { Prisma, User } from '@prisma/client';
import { AUTH_EVENT_TYPES } from '../events/types';
import { enqueueAuthEvent } from '../events/outbox';
import { prisma } from '../lib/prisma';

/**
 * Data-access layer for the `users` table.
 * Only the Authentication Service's `auth_db` is touched here.
 */
export const userRepository = {
  findByEmail(email: string): Promise<User | null> {
    return prisma.user.findUnique({ where: { email } });
  },

  findById(id: string): Promise<User | null> {
    return prisma.user.findUnique({ where: { id } });
  },

  /**
   * Create an unverified user, its first email-verification token, and the
   * `auth.user.registered` outbox event in one transaction, so registration can
   * never commit partial state or lose its event.
   */
  createWithVerificationToken(input: {
    email: string;
    passwordHash: string;
    verificationTokenHash: string;
    verificationTokenExpiresAt: Date;
  }): Promise<User> {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const occurredAt = new Date();
      const user = await tx.user.create({
        data: {
          email: input.email,
          passwordHash: input.passwordHash,
        },
      });

      await tx.emailVerificationToken.create({
        data: {
          userId: user.id,
          tokenHash: input.verificationTokenHash,
          expiresAt: input.verificationTokenExpiresAt,
        },
      });

      await enqueueAuthEvent(tx, {
        eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
        occurredAt,
        payload: {
          userId: user.id,
          email: user.email,
          registeredAt: occurredAt.toISOString(),
        },
      });

      return user;
    });
  },
};
