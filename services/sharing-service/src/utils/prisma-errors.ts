interface PrismaErrorMetadata {
  modelName?: unknown;
  target?: unknown;
}

export function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function getP2002Metadata(error: unknown): PrismaErrorMetadata | null {
  if (!isUniqueConstraintViolation(error)) {
    return null;
  }
  const meta = (error as { meta?: unknown }).meta;
  if (typeof meta !== 'object' || meta === null) {
    return null;
  }
  return meta as PrismaErrorMetadata;
}

function targetIncludesAny(metadata: PrismaErrorMetadata, candidates: string[]): boolean {
  const rawTarget = metadata.target;
  const targets = Array.isArray(rawTarget)
    ? rawTarget.filter((value): value is string => typeof value === 'string')
    : typeof rawTarget === 'string'
      ? [rawTarget]
      : [];
  return targets.some((target) => candidates.includes(target));
}

export function isProcessedTargetEventDuplicateViolation(error: unknown): boolean {
  const metadata = getP2002Metadata(error);
  if (!metadata || metadata.modelName !== 'ProcessedTargetEvent') {
    return false;
  }
  return targetIncludesAny(metadata, [
    'event_id',
    'eventId',
    'processed_target_events_pkey',
  ]);
}

/**
 * Return true for active user-share duplicate constraint violations (`P2002`
 * on `uq_shares_active_user_grant` or `Share` resource/recipient columns).
 */
export function isDuplicateActiveUserShareViolation(error: unknown): boolean {
  const metadata = getP2002Metadata(error);
  if (!metadata) {
    return false;
  }
  if (targetIncludesAny(metadata, ['uq_shares_active_user_grant'])) {
    return true;
  }
  if (metadata.modelName !== 'Share') {
    return false;
  }
  const rawTarget = metadata.target;
  const targets = Array.isArray(rawTarget)
    ? rawTarget.filter((value): value is string => typeof value === 'string')
    : typeof rawTarget === 'string'
      ? [rawTarget]
      : [];
  const normalized = targets.map((t) => t.replace(/_/g, '').toLowerCase());
  return (
    normalized.includes('resourcetype') &&
    normalized.includes('resourceid') &&
    normalized.includes('recipientuserid')
  );
}
