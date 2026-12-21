/**
 * Prisma unique-constraint violation (P2002). Used to translate concurrent
 * duplicate registrations into the same 409 response as the pre-check.
 */
export function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}
