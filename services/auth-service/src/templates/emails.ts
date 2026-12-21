/**
 * Email content templates.
 *
 * Templates are kept separate from transport/business logic so wording and
 * branding can change without touching AuthService. All dynamic values are
 * HTML-escaped before being embedded in the HTML body.
 */

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

export interface VerificationEmailInput {
  token: string;
  expiresInHours: number;
  appBaseUrl: string;
}

export interface PasswordResetEmailInput {
  token: string;
  expiresInMinutes: number;
  appBaseUrl: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildLink(appBaseUrl: string, path: string, token: string): string {
  const base = appBaseUrl.replace(/\/+$/, '');
  return `${base}${path}?token=${encodeURIComponent(token)}`;
}

function formatDuration(seconds: number): string {
  if (seconds % 3600 === 0 && seconds >= 3600) {
    const hours = seconds / 3600;
    return `${hours} hour${hours === 1 ? '' : 's'}`;
  }
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/** Build the "verify your email" message. */
export function buildVerificationEmail(
  input: VerificationEmailInput & { expiresInSeconds: number },
): EmailContent {
  const link = buildLink(input.appBaseUrl, '/verify-email', input.token);
  const expires = formatDuration(input.expiresInSeconds);

  const text = [
    'Welcome to Photo Gallery!',
    '',
    'Please verify your email address by opening the link below:',
    link,
    '',
    `This link expires in ${expires} and can be used only once.`,
    "If you did not create an account, you can safely ignore this email.",
  ].join('\n');

  const html = [
    '<p>Welcome to Photo Gallery!</p>',
    '<p>Please verify your email address by clicking the link below:</p>',
    `<p><a href="${escapeHtml(link)}">Verify email address</a></p>`,
    `<p>This link expires in ${escapeHtml(expires)} and can be used only once.</p>`,
    '<p>If you did not create an account, you can safely ignore this email.</p>',
  ].join('\n');

  return { subject: 'Verify your Photo Gallery email address', text, html };
}

/** Build the "reset your password" message. */
export function buildPasswordResetEmail(
  input: PasswordResetEmailInput & { expiresInSeconds: number },
): EmailContent {
  const link = buildLink(input.appBaseUrl, '/reset-password', input.token);
  const expires = formatDuration(input.expiresInSeconds);

  const text = [
    'Password reset requested',
    '',
    'Use the link below to choose a new password:',
    link,
    '',
    `This link expires in ${expires} and can be used only once.`,
    'If you did not request a password reset, you can safely ignore this email.',
  ].join('\n');

  const html = [
    '<p>Password reset requested</p>',
    '<p>Use the link below to choose a new password:</p>',
    `<p><a href="${escapeHtml(link)}">Reset password</a></p>`,
    `<p>This link expires in ${escapeHtml(expires)} and can be used only once.</p>`,
    '<p>If you did not request a password reset, you can safely ignore this email.</p>',
  ].join('\n');

  return { subject: 'Reset your Photo Gallery password', text, html };
}
