/**
 * Canonical UUID check used for path parameters and JWT `sub`/`sid` claims.
 * Accepts standard 8-4-4-4-12 hex UUID strings (any RFC 4122 version).
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}
