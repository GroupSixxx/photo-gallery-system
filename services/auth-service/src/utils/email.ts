/**
 * Canonical email normalization.
 *
 * Email addresses are stored and queried in lower-case trimmed form so that
 * `User@Example.com` and `user@example.com` map to the same account. The local
 * part is intentionally NOT stripped of dots or plus suffixes because those are
 * provider-specific semantics and altering them could merge distinct mailboxes.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
