const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/** Format a byte count using binary units with a sensible level of precision. */
export function formatBytes(bytes: number, fractionDigits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }

  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    BYTE_UNITS.length - 1,
  );
  const value = bytes / 1024 ** exponent;
  const digits = exponent === 0 ? 0 : fractionDigits;
  return `${value.toFixed(digits)} ${BYTE_UNITS[exponent]}`;
}

/** Format an ISO timestamp for display; returns a dash for missing/invalid input. */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

/** Format an ISO timestamp as a date only. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

/** Build up to two uppercase initials for an avatar fallback. */
export function getInitials(nameOrEmail: string | null | undefined): string {
  const value = (nameOrEmail ?? '').trim();
  if (!value) return '?';

  const localPart = value.includes('@') ? (value.split('@')[0] ?? value) : value;
  const words = localPart.split(/[\s._-]+/).filter((word) => word.length > 0);
  if (words.length === 0) return '?';

  const first = words[0]?.[0] ?? '';
  const second = words.length > 1 ? (words[1]?.[0] ?? '') : (words[0]?.[1] ?? '');
  return `${first}${second}`.toUpperCase() || '?';
}

/** Pluralize a noun with a count, e.g. `pluralize(2, 'photo')` => "2 photos". */
export function pluralize(count: number, singular: string, plural?: string): string {
  const noun = count === 1 ? singular : (plural ?? `${singular}s`);
  return `${count} ${noun}`;
}
