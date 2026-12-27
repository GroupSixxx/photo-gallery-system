interface PrismaErrorMetadata {
  modelName?: unknown;
  target?: unknown;
}

/**
 * Prisma unique-constraint violation (P2002).
 */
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

/**
 * Return true only for the `processed_media_events.event_id` primary key
 * constraint. Other P2002 failures must propagate as real processing errors.
 */
export function isProcessedMediaEventDuplicateViolation(error: unknown): boolean {
  const metadata = getP2002Metadata(error);
  if (!metadata || metadata.modelName !== 'ProcessedMediaEvent') {
    return false;
  }
  return targetIncludesAny(metadata, [
    'event_id',
    'eventId',
    'processed_media_events_pkey',
  ]);
}

/**
 * Return true only for the `album_media(album_id, media_id)` composite primary
 * key constraint. A position uniqueness violation must never be mistaken for a
 * duplicate membership.
 */
export function isAlbumMediaDuplicateViolation(error: unknown): boolean {
  const metadata = getP2002Metadata(error);
  if (!metadata || metadata.modelName !== 'AlbumMedia') {
    return false;
  }

  const rawTarget = metadata.target;
  const targets = Array.isArray(rawTarget)
    ? rawTarget.filter((value): value is string => typeof value === 'string')
    : typeof rawTarget === 'string'
      ? [rawTarget]
      : [];

  if (targets.some((target) => target === 'album_media_pkey')) {
    return true;
  }

  if (targets.length !== 2) {
    return false;
  }

  const normalized = targets.map((target) => target.replace(/_/g, '').toLowerCase());
  return normalized.includes('albumid') && normalized.includes('mediaid');
}
