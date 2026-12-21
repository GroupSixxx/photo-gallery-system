import type { AuthSession, User } from '@prisma/client';
import { prisma } from '../lib/prisma';

export type SessionWithUser = AuthSession & { user: User };

/**
 * Data-access layer for `auth_sessions`.
 *
 * Refresh-token rotation is implemented as a single conditional UPDATE
 * (`rotate`) matched on the session id AND the previously stored token hash.
 * Only one concurrent request can win that update, which prevents two
 * parallel refresh calls from both minting valid access tokens from the same
 * refresh token.
 */
export const sessionRepository = {
  create(input: {
    userId: string;
    refreshTokenHash: string;
    expiresAt: Date;
    userAgent: string | null;
    ipAddress: string | null;
  }): Promise<AuthSession> {
    return prisma.authSession.create({
      data: {
        userId: input.userId,
        refreshTokenHash: input.refreshTokenHash,
        expiresAt: input.expiresAt,
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
      },
    });
  },

  /** Find a non-revoked, non-expired session by its current refresh-token hash. */
  findActiveByCurrentHash(hash: string, now: Date): Promise<SessionWithUser | null> {
    return prisma.authSession.findFirst({
      where: {
        refreshTokenHash: hash,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      include: { user: true },
    });
  },

  /**
   * Find a non-revoked, non-expired session by its immediately previous
   * refresh-token hash. A match here means the caller replayed a token that
   * was already rotated out — the reuse-detection signal.
   */
  findActiveByPreviousHash(hash: string, now: Date): Promise<SessionWithUser | null> {
    return prisma.authSession.findFirst({
      where: {
        previousTokenHash: hash,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      include: { user: true },
    });
  },

  /**
   * Atomically rotate the refresh token. Returns the number of updated rows
   * (0 when another request already rotated or revoked the session).
   * The session's absolute `expiresAt` is intentionally not extended.
   */
  async rotate(input: {
    sessionId: string;
    expectedHash: string;
    newHash: string;
    lastUsedAt: Date;
    userAgent: string | null;
    ipAddress: string | null;
  }): Promise<number> {
    const result = await prisma.authSession.updateMany({
      where: {
        id: input.sessionId,
        refreshTokenHash: input.expectedHash,
        revokedAt: null,
      },
      data: {
        previousTokenHash: input.expectedHash,
        refreshTokenHash: input.newHash,
        lastUsedAt: input.lastUsedAt,
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
      },
    });
    return result.count;
  },

  /** Revoke one session owned by `userId`; idempotent (already-revoked rows are ignored). */
  async revokeByIdForUser(sessionId: string, userId: string, revokedAt: Date): Promise<number> {
    const result = await prisma.authSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt },
    });
    return result.count;
  },

  /** Revoke a single session regardless of owner (used on reuse/status detection). */
  async revokeById(sessionId: string, revokedAt: Date): Promise<number> {
    const result = await prisma.authSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt },
    });
    return result.count;
  },

  /** Revoke every active session of a user (logout-all, password reset). */
  async revokeAllForUser(userId: string, revokedAt: Date): Promise<number> {
    const result = await prisma.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt },
    });
    return result.count;
  },
};
