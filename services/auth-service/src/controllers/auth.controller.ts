import type { Request, Response } from 'express';
import { userRepository } from '../repositories/user.repository';
import { authService, type ClientContext } from '../services/auth.service';
import { normalizeEmail } from '../utils/email';
import { AppError, Errors } from '../utils/errors';
import type {
  ForgotPasswordBody,
  LoginBody,
  LookupUserByEmailBody,
  RefreshBody,
  RegisterBody,
  ResendVerificationBody,
  ResetPasswordBody,
  VerifyEmailBody,
} from '../validators/auth.validators';

/**
 * Thin HTTP layer for authentication endpoints.
 * Controllers only translate validated requests into service calls and shape
 * responses; all business rules live in AuthService.
 */

function clientContext(req: Request): ClientContext {
  const userAgent = req.get('user-agent');
  return {
    // Truncate to the column limits so oversized headers cannot cause DB errors.
    userAgent: userAgent ? userAgent.slice(0, 512) : null,
    ipAddress: req.ip ? req.ip.slice(0, 64) : null,
  };
}

function requireAuth(req: Request): { userId: string; sessionId: string } {
  if (!req.auth) {
    throw Errors.unauthenticated();
  }
  return { userId: req.auth.sub, sessionId: req.auth.sid };
}

export const authController = {
  async register(req: Request, res: Response): Promise<void> {
    const body = req.body as RegisterBody;
    const result = await authService.register(
      { email: body.email, password: body.password },
      clientContext(req),
    );
    res.status(201).json({
      message: 'Registration successful. Check your email to verify your account.',
      user: result.user,
    });
  },

  async login(req: Request, res: Response): Promise<void> {
    const body = req.body as LoginBody;
    const result = await authService.login(
      { email: body.email, password: body.password },
      clientContext(req),
    );
    res.status(200).json(result);
  },

  async refresh(req: Request, res: Response): Promise<void> {
    const body = req.body as RefreshBody;
    const tokens = await authService.refresh(
      { refreshToken: body.refreshToken },
      clientContext(req),
    );
    res.status(200).json(tokens);
  },

  async logout(req: Request, res: Response): Promise<void> {
    const auth = requireAuth(req);
    await authService.logout(auth);
    res.status(204).send();
  },

  async logoutAll(req: Request, res: Response): Promise<void> {
    const auth = requireAuth(req);
    await authService.logoutAll({ userId: auth.userId });
    res.status(204).send();
  },

  async verifyEmail(req: Request, res: Response): Promise<void> {
    const body = req.body as VerifyEmailBody;
    await authService.verifyEmail({ token: body.token });
    res.status(200).json({ message: 'Email verified successfully.' });
  },

  async resendVerification(req: Request, res: Response): Promise<void> {
    const body = req.body as ResendVerificationBody;
    await authService.resendVerification({ email: body.email });
    // Same response whether or not an unverified account exists.
    res.status(202).json({
      message:
        'If an unverified account exists for this email, a new verification email has been sent.',
    });
  },

  async forgotPassword(req: Request, res: Response): Promise<void> {
    const body = req.body as ForgotPasswordBody;
    await authService.forgotPassword({ email: body.email });
    res.status(202).json({
      message: 'If an account exists for this email, a password reset email has been sent.',
    });
  },

  async resetPassword(req: Request, res: Response): Promise<void> {
    const body = req.body as ResetPasswordBody;
    await authService.resetPassword({ token: body.token, newPassword: body.newPassword });
    res.status(200).json({ message: 'Password has been reset. Please sign in again.' });
  },

  async me(req: Request, res: Response): Promise<void> {
    const auth = requireAuth(req);
    const result = await authService.me(auth.userId);
    res.status(200).json(result);
  },
};

/** Internal-only endpoint used by Sharing Service; never exposed publicly. */
export const internalAuthController = {
  async lookupUserByEmail(req: Request, res: Response): Promise<void> {
    const body = req.body as LookupUserByEmailBody;
    const user = await userRepository.findByEmail(normalizeEmail(body.email));
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', 'No user was found with that email address.');
    }
    res.status(200).json({
      data: {
        userId: user.id,
        email: user.email,
      },
    });
  },
};
