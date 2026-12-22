import { createHash, randomBytes } from 'node:crypto';
import type { SharePermission } from '@prisma/client';

const PERMISSION_RANK: Record<SharePermission, number> = {
  VIEW: 1,
  COMMENT: 2,
  EDIT: 3,
};

export function generateShareToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashShareToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function permissionRank(permission: SharePermission): number {
  return PERMISSION_RANK[permission];
}

export function hasRequiredPermission(
  granted: SharePermission,
  required: SharePermission,
): boolean {
  return PERMISSION_RANK[granted] >= PERMISSION_RANK[required];
}

export function maxSharePermission(
  left: SharePermission | null,
  right: SharePermission | null,
): SharePermission | null {
  if (!left) {
    return right;
  }
  if (!right) {
    return left;
  }
  return PERMISSION_RANK[left] >= PERMISSION_RANK[right] ? left : right;
}
