import type { Prisma, User } from '@prisma/client';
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
   * Create an unverified user together with its first email-verification
   * token in one transaction, so registration can never leave a user without
   * a token row.
   */
  createWithVerificationToken(input: {
    email: string;
    passwordHash: string;
    verificationTokenHash: string;
    verificationTokenExpiresAt: Date;
  }): Promise<User> {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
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

      return user;
    });
  },
};
