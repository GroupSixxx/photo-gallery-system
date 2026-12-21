import type { EmailVerificationToken, PasswordResetToken, Prisma, User } from '@prisma/client';
import { AUTH_EVENT_TYPES } from '../events/types';
import { enqueueAuthEvent } from '../events/outbox';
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
   * Atomically consume a verification token, mark the owning user verified,
   * and insert `auth.user.email_verified` into the outbox. Returns the updated
   * user, or null if the token was already used or expired by the time the
   * transaction ran (e.g. two simultaneous verification requests).
   */
  verifyEmailWithToken(input: {
    tokenId: string;
    userId: string;
  }): Promise<User | null> {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const occurredAt = new Date();
      const consumed = await tx.emailVerificationToken.updateMany({
        where: {
          id: input.tokenId,
          userId: input.userId,
          usedAt: null,
          expiresAt: { gt: occurredAt },
        },
        data: { usedAt: occurredAt },
      });

      if (consumed.count === 0) {
        return null;
      }

      const user = await tx.user.update({
        where: { id: input.userId },
        data: {
          emailVerified: true,
          emailVerifiedAt: occurredAt,
        },
      });

      await enqueueAuthEvent(tx, {
        eventType: AUTH_EVENT_TYPES.EMAIL_VERIFIED,
        occurredAt,
        payload: {
          userId: user.id,
          email: user.email,
          verifiedAt: occurredAt.toISOString(),
        },
      });

      return user;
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
   * Consume a password-reset token, replace the password hash, revoke all
   * active sessions, and insert `auth.user.password_reset` into the outbox in
   * one transaction. Revoking sessions is part of the same commit so a stolen
   * session cannot survive a password reset. Returns the updated user, or null
   * when the token was already used or expired.
   */
  resetPasswordWithToken(input: {
    tokenId: string;
    userId: string;
    passwordHash: string;
  }): Promise<User | null> {
    return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const occurredAt = new Date();
      const consumed = await tx.passwordResetToken.updateMany({
        where: {
          id: input.tokenId,
          userId: input.userId,
          usedAt: null,
          expiresAt: { gt: occurredAt },
        },
        data: { usedAt: occurredAt },
      });

      if (consumed.count === 0) {
        return null;
      }

      const user = await tx.user.update({
        where: { id: input.userId },
        data: { passwordHash: input.passwordHash },
      });

      await tx.authSession.updateMany({
        where: { userId: input.userId, revokedAt: null },
        data: { revokedAt: occurredAt },
      });

      await enqueueAuthEvent(tx, {
        eventType: AUTH_EVENT_TYPES.PASSWORD_RESET,
        occurredAt,
        payload: {
          userId: user.id,
          email: user.email,
          resetAt: occurredAt.toISOString(),
        },
      });

      return user;
    });
  },
};
