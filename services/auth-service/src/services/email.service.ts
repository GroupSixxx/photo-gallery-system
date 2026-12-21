import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config';
import { logger } from '../lib/logger';
import {
  buildPasswordResetEmail,
  buildVerificationEmail,
  type EmailContent,
} from '../templates/emails';

/**
 * SMTP email delivery through the local Mailpit container.
 *
 * Mailpit accepts any credentials over plain SMTP in local development; in
 * Compose the service connects to host `mailpit`, port `1025`. Tokens are
 * embedded only in the message body and are never logged.
 */

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE,
      auth:
        config.SMTP_USER && config.SMTP_PASSWORD
          ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD }
          : undefined,
    });
  }
  return transporter;
}

async function deliver(to: string, content: EmailContent): Promise<void> {
  const info = await getTransporter().sendMail({
    from: config.EMAIL_FROM,
    to,
    subject: content.subject,
    text: content.text,
    html: content.html,
  });
  // Log only the transport message id (never the recipient or token).
  logger.info('Email sent', { messageId: info.messageId });
}

export const emailService = {
  /** Send the account email-verification message. */
  async sendVerificationEmail(input: { to: string; token: string }): Promise<void> {
    const content = buildVerificationEmail({
      token: input.token,
      appBaseUrl: config.APP_BASE_URL,
      expiresInSeconds: config.EMAIL_VERIFICATION_TOKEN_TTL_SECONDS,
      expiresInHours: config.EMAIL_VERIFICATION_TOKEN_TTL_SECONDS / 3600,
    });
    await deliver(input.to, content);
  },

  /** Send the password-reset message. */
  async sendPasswordResetEmail(input: { to: string; token: string }): Promise<void> {
    const content = buildPasswordResetEmail({
      token: input.token,
      appBaseUrl: config.APP_BASE_URL,
      expiresInSeconds: config.PASSWORD_RESET_TOKEN_TTL_SECONDS,
      expiresInMinutes: config.PASSWORD_RESET_TOKEN_TTL_SECONDS / 60,
    });
    await deliver(input.to, content);
  },
};
