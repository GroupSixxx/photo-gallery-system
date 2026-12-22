/**
 * Prisma unique-constraint violation (P2002). Used to detect duplicate event
 * IDs in the idempotency ledger under concurrent delivery.
 */
export function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}
