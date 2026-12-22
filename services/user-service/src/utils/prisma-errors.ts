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

interface PrismaErrorMetadata {
  modelName?: unknown;
  target?: unknown;
}

/**
 * Return true only for the `processed_auth_events.event_id` primary-key
 * constraint. Other P2002 failures must propagate as real processing errors
 * instead of being mistaken for duplicate events.
 */
export function isProcessedAuthEventDuplicateViolation(error: unknown): boolean {
  if (!isUniqueConstraintViolation(error)) {
    return false;
  }

  const meta = (error as { meta?: unknown }).meta;
  if (typeof meta !== 'object' || meta === null) {
    return false;
  }

  const metadata = meta as PrismaErrorMetadata;
  // Prisma includes `modelName` for model-level unique violations. Requiring it
  // avoids misclassifying an unrelated P2002 whose metadata happens to mention
  // an `event_id` target.
  if (metadata.modelName !== 'ProcessedAuthEvent') {
    return false;
  }

  const rawTarget = metadata.target;
  const targets = Array.isArray(rawTarget)
    ? rawTarget.filter((value): value is string => typeof value === 'string')
    : typeof rawTarget === 'string'
      ? [rawTarget]
      : [];

  if (targets.length === 0) {
    return false;
  }

  return targets.some(
    (target) =>
      target === 'event_id' ||
      target === 'processed_auth_events_pkey' ||
      target === 'processed_auth_events_event_id_key',
  );
}
