import type { EmailVerificationToken, PasswordResetToken, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

/**
 * Data-access layer for the single-use verification and password-reset tokens.
 * Callers always pass SHA-256 hashes; raw tokens never reach the database.
 */
export const tokenRepository = {
  /**
   * Issue a new verification token, removing any previous unused tokens for
   * the user so only the most recent email link remains valid.
   */
  createEmailVerificationToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<EmailVerificationToken> {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.emailVerificationToken.deleteMany({
        where: { userId: input.userId, usedAt: null },
      });
      return tx.emailVerificationToken.create({
        data: {
          userId: input.userId,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
        },
      });
    });
  },

  findEmailVerificationByHash(hash: string): Promise<EmailVerificationToken | null> {
    return prisma.emailVerificationToken.findUnique({ where: { tokenHash: hash } });
  },

  /**
   * Atomically consume a verification token and mark the owning user verified.
   * Returns false if the token was already used or expired by the time the
   * transaction ran (e.g. two simultaneous verification requests).
   */
  verifyEmailWithToken(input: {
    tokenId: string;
    userId: string;
    now: Date;
  }): Promise<boolean> {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const consumed = await tx.emailVerificationToken.updateMany({
        where: {
          id: input.tokenId,
          userId: input.userId,
          usedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { usedAt: input.now },
      });

      if (consumed.count === 0) {
        return false;
      }

      await tx.user.update({
        where: { id: input.userId },
        data: {
          emailVerified: true,
          emailVerifiedAt: input.now,
        },
      });

      return true;
    });
  },

  /** Issue a new reset token, invalidating previous unused reset tokens. */
  createPasswordResetToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<PasswordResetToken> {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.passwordResetToken.deleteMany({
        where: { userId: input.userId, usedAt: null },
      });
      return tx.passwordResetToken.create({
        data: {
          userId: input.userId,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
        },
      });
    });
  },

  findPasswordResetByHash(hash: string): Promise<PasswordResetToken | null> {
    return prisma.passwordResetToken.findUnique({ where: { tokenHash: hash } });
  },

  /**
   * Consume a password-reset token, replace the password hash and revoke all
   * active sessions in one transaction. Revoking sessions is part of the same
   * commit so a stolen session cannot survive a password reset.
   */
  resetPasswordWithToken(input: {
    tokenId: string;
    userId: string;
    passwordHash: string;
    now: Date;
  }): Promise<boolean> {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const consumed = await tx.passwordResetToken.updateMany({
        where: {
          id: input.tokenId,
          userId: input.userId,
          usedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { usedAt: input.now },
      });

      if (consumed.count === 0) {
        return false;
      }

      await tx.user.update({
        where: { id: input.userId },
        data: { passwordHash: input.passwordHash },
      });

      await tx.authSession.updateMany({
        where: { userId: input.userId, revokedAt: null },
        data: { revokedAt: input.now },
      });

      return true;
    });
  },
};
