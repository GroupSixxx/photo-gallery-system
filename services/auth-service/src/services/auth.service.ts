import type { AccountStatus, User } from '@prisma/client';
import { config } from '../config';
import { logger } from '../lib/logger';
import { publishEmailVerified, publishPasswordReset, publishUserRegistered } from '../events/publisher';
import { sessionRepository } from '../repositories/session.repository';
import { tokenRepository } from '../repositories/token.repository';
import { userRepository } from '../repositories/user.repository';
import { normalizeEmail } from '../utils/email';
import { Errors } from '../utils/errors';
import { signAccessToken } from '../utils/jwt';
import { getDummyPasswordHash, hashPassword, verifyPassword } from '../utils/password';
import { isUniqueConstraintViolation } from '../utils/prisma-errors';
import { generateOpaqueToken, hashToken, isExpired, secondsFromNow } from '../utils/tokens';
import { emailService } from './email.service';

export interface PublicUser {
  id: string;
  email: string;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  accountStatus: AccountStatus;
  createdAt: string;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
}

export interface AuthResult extends IssuedTokens {
  user: PublicUser;
}

export interface ClientContext {
  userAgent: string | null;
  ipAddress: string | null;
}

function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null,
    accountStatus: user.accountStatus,
    createdAt: user.createdAt.toISOString(),
  };
}

function buildTokens(input: {
  userId: string;
  sessionId: string;
  email: string;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}): IssuedTokens {
  const access = signAccessToken({
    userId: input.userId,
    sessionId: input.sessionId,
    email: input.email,
  });

  return {
    accessToken: access.token,
    refreshToken: input.refreshToken,
    tokenType: 'Bearer',
    expiresIn: access.expiresInSeconds,
    accessTokenExpiresAt: access.expiresAt.toISOString(),
    refreshTokenExpiresAt: input.refreshTokenExpiresAt.toISOString(),
  };
}

async function issueVerificationEmail(user: User): Promise<void> {
  const token = generateOpaqueToken(32);
  await tokenRepository.createEmailVerificationToken({
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt: secondsFromNow(config.EMAIL_VERIFICATION_TOKEN_TTL_SECONDS),
  });
  await emailService.sendVerificationEmail({ to: user.email, token });
}

/**
 * Authentication business logic.
 *
 * Security-sensitive decisions are documented inline:
 * - only hashes of refresh/verification/reset tokens are persisted;
 * - login responses are identical for unknown email and wrong password;
 * - refresh tokens rotate atomically and replayed rotated tokens revoke the
 *   whole session;
 * - password reset revokes all sessions in the same transaction.
 */
export const authService = {
  /**
   * Register a new account and send a verification email.
   *
   * If SMTP delivery fails the user still exists (unverified) and can recover
   * via `POST /resend-verification`; a 503 EMAIL_DELIVERY_FAILED is returned
   * so the failure is not silent. The `auth.user.registered` event is emitted
   * regardless, because the account was in fact created.
   */
  async register(
    input: { email: string; password: string },
    _context: ClientContext,
  ): Promise<{ user: PublicUser }> {
    const email = normalizeEmail(input.email);

    const existing = await userRepository.findByEmail(email);
    if (existing) {
      throw Errors.emailAlreadyRegistered();
    }

    const passwordHash = await hashPassword(input.password);
    const verificationToken = generateOpaqueToken(32);

    let user: User;
    try {
      user = await userRepository.createWithVerificationToken({
        email,
        passwordHash,
        verificationTokenHash: hashToken(verificationToken),
        verificationTokenExpiresAt: secondsFromNow(config.EMAIL_VERIFICATION_TOKEN_TTL_SECONDS),
      });
    } catch (error) {
      // Two concurrent registrations for the same email: the unique index is
      // the source of truth, the pre-check above is only an optimization.
      if (isUniqueConstraintViolation(error)) {
        throw Errors.emailAlreadyRegistered();
      }
      throw error;
    }

    await publishUserRegistered(user);

    try {
      await emailService.sendVerificationEmail({ to: user.email, token: verificationToken });
    } catch (error) {
      logger.error('Verification email delivery failed during registration', {
        userId: user.id,
        reason: error instanceof Error ? error.message : 'unknown',
      });
      throw Errors.emailDeliveryFailed();
    }

    return { user: toPublicUser(user) };
  },

  /**
   * Authenticate a verified, active account and open a new session.
   * Unknown-email and wrong-password attempts both run bcrypt so response
   * body and timing do not reveal whether the account exists.
   */
  async login(
    input: { email: string; password: string },
    context: ClientContext,
  ): Promise<AuthResult> {
    const email = normalizeEmail(input.email);
    const user = await userRepository.findByEmail(email);

    if (!user) {
      await verifyPassword(input.password, await getDummyPasswordHash());
      throw Errors.invalidCredentials();
    }

    const passwordMatches = await verifyPassword(input.password, user.passwordHash);
    if (!passwordMatches) {
      throw Errors.invalidCredentials();
    }

    if (!user.emailVerified) {
      throw Errors.emailNotVerified();
    }

    if (user.accountStatus !== 'ACTIVE') {
      throw Errors.accountNotActive();
    }

    const now = new Date();
    const refreshToken = generateOpaqueToken(48);
    const refreshTokenExpiresAt = secondsFromNow(config.REFRESH_TOKEN_TTL_SECONDS, now);

    const session = await sessionRepository.create({
      userId: user.id,
      refreshTokenHash: hashToken(refreshToken),
      expiresAt: refreshTokenExpiresAt,
      userAgent: context.userAgent,
      ipAddress: context.ipAddress,
    });

    const tokens = buildTokens({
      userId: user.id,
      sessionId: session.id,
      email: user.email,
      refreshToken,
      refreshTokenExpiresAt,
    });

    return { ...tokens, user: toPublicUser(user) };
  },

  /**
   * Rotate a refresh token and issue a fresh access token.
   *
   * Reuse policy: the session keeps the hash of the immediately previous
   * refresh token. Presenting that old token (already rotated) is treated as
   * replay — the session is revoked and 401 REFRESH_TOKEN_REUSE is returned.
   * Only the latest previous token is tracked; older tokens simply fail
   * validation. Session expiry is absolute and not extended by rotation.
   */
  async refresh(
    input: { refreshToken: string },
    context: ClientContext,
  ): Promise<IssuedTokens> {
    const now = new Date();
    const presentedHash = hashToken(input.refreshToken);

    const session = await sessionRepository.findActiveByCurrentHash(presentedHash, now);
    if (!session) {
      const replayed = await sessionRepository.findActiveByPreviousHash(presentedHash, now);
      if (replayed) {
        await sessionRepository.revokeById(replayed.id, now);
        logger.warn('Refresh token reuse detected; session revoked', {
          sessionId: replayed.id,
          userId: replayed.userId,
        });
        throw Errors.refreshTokenReuse();
      }
      throw Errors.invalidRefreshToken();
    }

    // Re-check account state on every refresh so a suspension/disable takes
    // effect as soon as the short-lived access token expires.
    if (!session.user.emailVerified) {
      await sessionRepository.revokeById(session.id, now);
      throw Errors.emailNotVerified();
    }
    if (session.user.accountStatus !== 'ACTIVE') {
      await sessionRepository.revokeById(session.id, now);
      throw Errors.accountNotActive();
    }

    const newRefreshToken = generateOpaqueToken(48);
    const rotated = await sessionRepository.rotate({
      sessionId: session.id,
      expectedHash: presentedHash,
      newHash: hashToken(newRefreshToken),
      lastUsedAt: now,
      userAgent: context.userAgent,
      ipAddress: context.ipAddress,
    });

    if (rotated === 0) {
      // Another request rotated or revoked the session between our lookup and
      // update. Treat the duplicate as potential reuse if it is now the
      // recorded previous token, otherwise as an invalid token.
      const replayed = await sessionRepository.findActiveByPreviousHash(presentedHash, now);
      if (replayed) {
        await sessionRepository.revokeById(replayed.id, now);
        logger.warn('Concurrent refresh token reuse detected; session revoked', {
          sessionId: replayed.id,
          userId: replayed.userId,
        });
        throw Errors.refreshTokenReuse();
      }
      throw Errors.invalidRefreshToken();
    }

    return buildTokens({
      userId: session.user.id,
      sessionId: session.id,
      email: session.user.email,
      refreshToken: newRefreshToken,
      refreshTokenExpiresAt: session.expiresAt,
    });
  },

  /** Revoke the caller's current session. Safe to retry (idempotent). */
  async logout(input: { userId: string; sessionId: string }): Promise<void> {
    await sessionRepository.revokeByIdForUser(input.sessionId, input.userId, new Date());
  },

  /** Revoke every active session of the authenticated user. */
  async logoutAll(input: { userId: string }): Promise<void> {
    await sessionRepository.revokeAllForUser(input.userId, new Date());
  },

  /**
   * Consume a single-use verification token and mark the email verified.
   * Expired and already-used tokens are rejected with distinct codes without
   * mutating the account.
   */
  async verifyEmail(input: { token: string }): Promise<void> {
    const tokenHash = hashToken(input.token);
    const record = await tokenRepository.findEmailVerificationByHash(tokenHash);

    if (!record) {
      throw Errors.invalidToken();
    }
    if (record.usedAt) {
      throw Errors.tokenAlreadyUsed();
    }

    const now = new Date();
    if (isExpired(record.expiresAt, now)) {
      throw Errors.tokenExpired();
    }

    const verified = await tokenRepository.verifyEmailWithToken({
      tokenId: record.id,
      userId: record.userId,
      now,
    });

    if (!verified) {
      // Lost a race with another verification or the token expired in between.
      const latest = await tokenRepository.findEmailVerificationByHash(tokenHash);
      if (latest?.usedAt) {
        throw Errors.tokenAlreadyUsed();
      }
      throw Errors.tokenExpired();
    }

    const user = await userRepository.findById(record.userId);
    if (user) {
      await publishEmailVerified(user);
    }
  },

  /**
   * Issue a fresh verification email. Always resolves without revealing
   * whether the email belongs to an unverified account (enumeration safety).
   */
  async resendVerification(input: { email: string }): Promise<void> {
    const email = normalizeEmail(input.email);
    const user = await userRepository.findByEmail(email);

    if (!user || user.emailVerified || user.accountStatus !== 'ACTIVE') {
      return;
    }

    try {
      await issueVerificationEmail(user);
    } catch (error) {
      // Do not propagate: the endpoint responds generically for all emails.
      logger.error('Failed to resend verification email', {
        userId: user.id,
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }
  },

  /**
   * Start a password reset. Always resolves generically so attackers cannot
   * probe for registered addresses.
   */
  async forgotPassword(input: { email: string }): Promise<void> {
    const email = normalizeEmail(input.email);
    const user = await userRepository.findByEmail(email);

    if (!user || user.accountStatus !== 'ACTIVE') {
      return;
    }

    try {
      const token = generateOpaqueToken(32);
      await tokenRepository.createPasswordResetToken({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: secondsFromNow(config.PASSWORD_RESET_TOKEN_TTL_SECONDS),
      });
      await emailService.sendPasswordResetEmail({ to: user.email, token });
    } catch (error) {
      logger.error('Failed to send password reset email', {
        userId: user.id,
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }
  },

  /**
   * Complete a password reset. In one transaction the token is consumed, the
   * password hash replaced and every active session revoked.
   */
  async resetPassword(input: { token: string; newPassword: string }): Promise<void> {
    const tokenHash = hashToken(input.token);
    const record = await tokenRepository.findPasswordResetByHash(tokenHash);

    if (!record) {
      throw Errors.invalidToken();
    }
    if (record.usedAt) {
      throw Errors.tokenAlreadyUsed();
    }

    const now = new Date();
    if (isExpired(record.expiresAt, now)) {
      throw Errors.tokenExpired();
    }

    const passwordHash = await hashPassword(input.newPassword);
    const reset = await tokenRepository.resetPasswordWithToken({
      tokenId: record.id,
      userId: record.userId,
      passwordHash,
      now,
    });

    if (!reset) {
      const latest = await tokenRepository.findPasswordResetByHash(tokenHash);
      if (latest?.usedAt) {
        throw Errors.tokenAlreadyUsed();
      }
      throw Errors.tokenExpired();
    }

    const user = await userRepository.findById(record.userId);
    if (user) {
      await publishPasswordReset(user);
    }
  },

  /** Return the authenticated user's basic authentication information. */
  async me(userId: string): Promise<{ user: PublicUser }> {
    const user = await userRepository.findById(userId);
    if (!user) {
      throw Errors.unauthenticated();
    }
    return { user: toPublicUser(user) };
  },
};
