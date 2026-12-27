import { randomUUID } from 'node:crypto';
import {
  Prisma,
  type Share,
  type ShareGrantSource,
  type SharePermission,
  type ShareResourceType,
} from '@prisma/client';
import { SHARING_EVENT_TYPES } from '../events/types';
import { prisma } from '../lib/prisma';
import { outboxEventRepository } from '../repositories/outbox.repository';
import { processedTargetEventRepository } from '../repositories/processed-target-event.repository';
import { shareRepository } from '../repositories/share.repository';
import { Errors } from '../utils/errors';
import { buildPaginationMeta, type PaginationMeta } from '../utils/pagination';
import {
  generateShareToken,
  hasRequiredPermission,
  hashShareToken,
  permissionRank,
} from '../utils/permissions';
import { isDuplicateActiveUserShareViolation } from '../utils/prisma-errors';
import type {
  AccessCheckBody,
  CreateShareBody,
  ListSharesQuery,
  ResolvePublicShareBody,
  UpdateShareBody,
} from '../validators/sharing.validators';
import {
  authServiceClient,
  type UserDirectoryClient,
} from './auth.client';
import {
  targetServiceClient,
  type TargetValidationClient,
} from './target.client';

export type TransactionRunner = <T>(
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: {
    isolationLevel?: Prisma.TransactionIsolationLevel;
    maxWait?: number;
    timeout?: number;
  },
) => Promise<T>;

export type ShareStatus = 'active' | 'expired' | 'revoked';

export interface ShareView {
  id: string;
  resourceType: ShareResourceType;
  resourceId: string;
  ownerId: string;
  recipientUserId: string | null;
  recipientEmail: string | null;
  permission: SharePermission;
  isPublic: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
  status: ShareStatus;
}

export interface CreateShareResult extends ShareView {
  shareToken?: string;
}

export interface ListSharesResult {
  items: ShareView[];
  meta: PaginationMeta;
}

export interface PublicShareResolutionView {
  shareId: string;
  resourceType: ShareResourceType;
  resourceId: string;
  ownerId: string;
  permission: SharePermission;
  isPublic: true;
  expiresAt: string | null;
}

export type AccessDeniedReason =
  | 'SHARE_EXPIRED'
  | 'NO_ACTIVE_SHARE'
  | 'INSUFFICIENT_PERMISSION'
  | 'TARGET_DELETED';

export interface AccessCheckResult {
  allowed: boolean;
  effectivePermission: SharePermission | null;
  requiredPermission: SharePermission;
  grantedBy: ShareGrantSource | null;
  shareId: string | null;
  reason?: AccessDeniedReason;
}

export interface CallerContext {
  bearerToken: string;
  requestId?: string;
}

export interface SharingServiceDependencies {
  shares?: Pick<
    typeof shareRepository,
    | 'lockResource'
    | 'create'
    | 'findById'
    | 'findByIdForUpdate'
    | 'findByTokenHash'
    | 'findActiveUserGrant'
    | 'findNonRevokedUserGrant'
    | 'listOutgoing'
    | 'listIncoming'
    | 'updateGrant'
    | 'revoke'
    | 'recordAccessAudit'
  >;
  processedEvents?: Pick<typeof processedTargetEventRepository, 'hasDeletionTombstone'>;
  outbox?: Pick<typeof outboxEventRepository, 'enqueue'>;
  targetClient?: TargetValidationClient;
  directoryClient?: UserDirectoryClient;
  transact?: TransactionRunner;
  clock?: () => Date;
  generateId?: () => string;
  generateToken?: () => string;
}

const defaultTransact: TransactionRunner = (callback, options) =>
  prisma.$transaction(callback, { isolationLevel: 'ReadCommitted', ...options });

function computeShareStatus(share: Share, now: Date): ShareStatus {
  if (share.revokedAt !== null) {
    return 'revoked';
  }
  if (share.expiresAt !== null && share.expiresAt <= now) {
    return 'expired';
  }
  return 'active';
}

function toShareView(share: Share, now: Date): ShareView {
  return {
    id: share.id,
    resourceType: share.resourceType,
    resourceId: share.resourceId,
    ownerId: share.ownerId,
    recipientUserId: share.recipientUserId,
    recipientEmail: share.recipientEmail,
    permission: share.permission,
    isPublic: share.isPublic,
    expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
    revokedAt: share.revokedAt ? share.revokedAt.toISOString() : null,
    createdAt: share.createdAt.toISOString(),
    updatedAt: share.updatedAt.toISOString(),
    status: computeShareStatus(share, now),
  };
}

function parseFutureExpiration(
  expiresAt: string | null | undefined,
  now: Date,
): Date | null | undefined {
  if (expiresAt === undefined) {
    return undefined;
  }
  if (expiresAt === null) {
    return null;
  }
  const parsed = new Date(expiresAt);
  if (Number.isNaN(parsed.getTime()) || parsed <= now) {
    throw Errors.validation([
      {
        field: 'expiresAt',
        message: 'expiresAt must be a future timestamp.',
      },
    ]);
  }
  return parsed;
}

function targetDeletedError(resourceType: ShareResourceType): Error {
  return resourceType === 'ALBUM' ? Errors.albumNotFound() : Errors.mediaNotFound();
}

export class SharingService {
  private readonly shares: NonNullable<SharingServiceDependencies['shares']>;
  private readonly processedEvents: NonNullable<SharingServiceDependencies['processedEvents']>;
  private readonly outbox: NonNullable<SharingServiceDependencies['outbox']>;
  private readonly targetClient: TargetValidationClient;
  private readonly directoryClient: UserDirectoryClient;
  private readonly transact: TransactionRunner;
  private readonly clock: () => Date;
  private readonly generateId: () => string;
  private readonly generateToken: () => string;

  constructor(dependencies: SharingServiceDependencies = {}) {
    this.shares = dependencies.shares ?? shareRepository;
    this.processedEvents = dependencies.processedEvents ?? processedTargetEventRepository;
    this.outbox = dependencies.outbox ?? outboxEventRepository;
    this.targetClient = dependencies.targetClient ?? targetServiceClient;
    this.directoryClient = dependencies.directoryClient ?? authServiceClient;
    this.transact = dependencies.transact ?? defaultTransact;
    this.clock = dependencies.clock ?? (() => new Date());
    this.generateId = dependencies.generateId ?? (() => randomUUID());
    this.generateToken = dependencies.generateToken ?? generateShareToken;
  }

  /**
   * Create a user-to-user or public token share.
   * Validates resource existence and caller ownership outside DB transactions.
   */
  async createShare(
    callerId: string,
    input: CreateShareBody,
    context: CallerContext,
  ): Promise<CreateShareResult> {
    const now = this.clock();
    const parsedExpiresAt = parseFutureExpiration(input.expiresAt, now) ?? null;

    const validatedTarget = await this.targetClient.validateTarget({
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      bearerToken: context.bearerToken,
      requestId: context.requestId,
    });

    if (validatedTarget.ownerId !== callerId.toLowerCase()) {
      throw Errors.forbidden('Only the resource owner can create shares.');
    }

    let recipientUserId = input.isPublic ? null : (input.recipientUserId ?? null);
    const recipientEmail = input.isPublic ? null : (input.recipientEmail ?? null);
    if (!input.isPublic && recipientEmail) {
      const resolvedRecipient = await this.directoryClient.lookupByEmail({
        email: recipientEmail,
        requestId: context.requestId,
      });
      recipientUserId = resolvedRecipient.userId;
    }
    if (!input.isPublic && recipientUserId === validatedTarget.ownerId) {
      throw Errors.conflict(
        'Resource owner already holds full privileges and cannot be added as a recipient.',
      );
    }

    const rawToken = input.isPublic ? this.generateToken() : null;
    const tokenHash = rawToken !== null ? hashShareToken(rawToken) : null;
    const shareId = this.generateId();

    try {
      const created = await this.transact(
        async (tx) => {
          await this.shares.lockResource(
            validatedTarget.resourceType,
            validatedTarget.resourceId,
            tx,
          );

          const tombstoned = await this.processedEvents.hasDeletionTombstone(
            validatedTarget.resourceType,
            validatedTarget.resourceId,
            tx,
          );
          if (tombstoned) {
            throw targetDeletedError(validatedTarget.resourceType);
          }

          if (!input.isPublic && recipientUserId) {
            const existing = await this.shares.findNonRevokedUserGrant(
              validatedTarget.resourceType,
              validatedTarget.resourceId,
              recipientUserId,
              tx,
            );
            if (existing) {
              const isExpired = existing.expiresAt !== null && existing.expiresAt <= now;
              if (!isExpired) {
                throw Errors.conflict(
                  'An active share already exists for this recipient and resource.',
                );
              }

              // Supersede the expired non-revoked grant atomically so the old
              // record remains preserved for history/audit, Reporting active-share
              // counts reconcile, and uq_shares_active_user_grant permits replacement.
              const revokedExpired = await this.shares.revoke(existing.id, now, tx);
              await this.outbox.enqueue(
                {
                  eventId: this.generateId(),
                  eventType: SHARING_EVENT_TYPES.REVOKED,
                  correlationId: context.requestId,
                  occurredAt: now,
                  payload: {
                    shareId: revokedExpired.id,
                    resourceType: revokedExpired.resourceType,
                    resourceId: revokedExpired.resourceId,
                    revokedAt: now.toISOString(),
                  },
                },
                tx,
              );
            }
          }

          const share = await this.shares.create(
            {
              id: shareId,
              resourceType: validatedTarget.resourceType,
              resourceId: validatedTarget.resourceId,
              ownerId: validatedTarget.ownerId,
              recipientUserId,
              recipientEmail,
              permission: input.permission,
              isPublic: input.isPublic,
              tokenHash,
              expiresAt: parsedExpiresAt,
              createdAt: now,
              updatedAt: now,
            },
            tx,
          );

          await this.outbox.enqueue(
            {
              eventId: this.generateId(),
              eventType: SHARING_EVENT_TYPES.CREATED,
              correlationId: context.requestId,
              occurredAt: now,
              payload: {
                shareId: share.id,
                resourceType: share.resourceType,
                resourceId: share.resourceId,
                ownerId: share.ownerId,
                recipientUserId: share.recipientUserId,
                permission: share.permission,
                expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
                isPublic: share.isPublic,
                createdAt: share.createdAt.toISOString(),
              },
            },
            tx,
          );

          return share;
        },
        { isolationLevel: 'ReadCommitted' },
      );

      const view = toShareView(created, now);
      return rawToken !== null ? { ...view, shareToken: rawToken } : view;
    } catch (error) {
      if (isDuplicateActiveUserShareViolation(error)) {
        throw Errors.conflict(
          'An active share already exists for this recipient and resource.',
        );
      }
      throw error;
    }
  }

  async listOutgoingShares(
    callerId: string,
    query: ListSharesQuery,
  ): Promise<ListSharesResult> {
    const now = this.clock();
    const skip = (query.page - 1) * query.pageSize;

    const { items, total } = await this.shares.listOutgoing(callerId.toLowerCase(), {
      resourceType: query.resourceType,
      resourceId: query.resourceId,
      status: query.status,
      now,
      skip,
      take: query.pageSize,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    });

    return {
      items: items.map((item) => toShareView(item, now)),
      meta: buildPaginationMeta(query.page, query.pageSize, total),
    };
  }

  async listIncomingShares(
    callerId: string,
    query: ListSharesQuery,
  ): Promise<ListSharesResult> {
    const now = this.clock();
    const skip = (query.page - 1) * query.pageSize;

    const { items, total } = await this.shares.listIncoming(callerId.toLowerCase(), {
      resourceType: query.resourceType,
      resourceId: query.resourceId,
      status: query.status,
      now,
      skip,
      take: query.pageSize,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    });

    return {
      items: items.map((item) => toShareView(item, now)),
      meta: buildPaginationMeta(query.page, query.pageSize, total),
    };
  }

  async getShare(callerId: string, shareId: string): Promise<ShareView> {
    const now = this.clock();
    const normalizedCallerId = callerId.toLowerCase();
    const share = await this.shares.findById(shareId.toLowerCase());

    if (!share) {
      throw Errors.notFound('Share was not found.');
    }

    const isOwner = share.ownerId === normalizedCallerId;
    const isRecipient = !share.isPublic && share.recipientUserId === normalizedCallerId;
    if (!isOwner && !isRecipient) {
      throw Errors.forbidden('You do not have permission to view this share.');
    }

    return toShareView(share, now);
  }

  async updateShare(
    callerId: string,
    shareId: string,
    input: UpdateShareBody,
    context: { requestId?: string } = {},
  ): Promise<ShareView> {
    const now = this.clock();
    const normalizedCallerId = callerId.toLowerCase();
    const normalizedShareId = shareId.toLowerCase();
    const parsedExpiresAt = parseFutureExpiration(input.expiresAt, now);

    const updated = await this.transact(
      async (tx) => {
        // Read resource tuple first so every mutating transaction acquires locks in
        // strict canonical order: lockResource(resourceType, resourceId) -> share row.
        const preview = await this.shares.findById(normalizedShareId, tx);
        if (!preview) {
          throw Errors.notFound('Share was not found.');
        }

        await this.shares.lockResource(preview.resourceType, preview.resourceId, tx);

        const existing = await this.shares.findByIdForUpdate(normalizedShareId, tx);
        if (!existing) {
          throw Errors.notFound('Share was not found.');
        }

        if (existing.ownerId !== normalizedCallerId) {
          throw Errors.forbidden('Only the resource owner can update this share.');
        }

        if (existing.revokedAt !== null) {
          throw Errors.conflict('Revoked shares cannot be updated.');
        }

        const tombstoned = await this.processedEvents.hasDeletionTombstone(
          existing.resourceType,
          existing.resourceId,
          tx,
        );
        if (tombstoned) {
          throw targetDeletedError(existing.resourceType);
        }

        const saved = await this.shares.updateGrant(
          existing.id,
          {
            ...(input.permission !== undefined ? { permission: input.permission } : {}),
            ...(parsedExpiresAt !== undefined ? { expiresAt: parsedExpiresAt } : {}),
            updatedAt: now,
          },
          tx,
        );

        await this.outbox.enqueue(
          {
            eventId: this.generateId(),
            eventType: SHARING_EVENT_TYPES.UPDATED,
            correlationId: context.requestId,
            occurredAt: now,
            payload: {
              shareId: saved.id,
              resourceType: saved.resourceType,
              resourceId: saved.resourceId,
              permission: saved.permission,
              expiresAt: saved.expiresAt ? saved.expiresAt.toISOString() : null,
              updatedAt: saved.updatedAt.toISOString(),
            },
          },
          tx,
        );

        return saved;
      },
      { isolationLevel: 'ReadCommitted' },
    );

    return toShareView(updated, now);
  }

  async revokeShare(
    callerId: string,
    shareId: string,
    context: { requestId?: string } = {},
  ): Promise<ShareView> {
    const now = this.clock();
    const normalizedCallerId = callerId.toLowerCase();
    const normalizedShareId = shareId.toLowerCase();

    const revoked = await this.transact(
      async (tx) => {
        const preview = await this.shares.findById(normalizedShareId, tx);
        if (!preview) {
          throw Errors.notFound('Share was not found.');
        }

        await this.shares.lockResource(preview.resourceType, preview.resourceId, tx);

        const existing = await this.shares.findByIdForUpdate(normalizedShareId, tx);
        if (!existing) {
          throw Errors.notFound('Share was not found.');
        }

        if (existing.ownerId !== normalizedCallerId) {
          throw Errors.forbidden('Only the resource owner can revoke this share.');
        }

        // Idempotent revoke: avoid emitting duplicate sharing.revoked events.
        if (existing.revokedAt !== null) {
          return existing;
        }

        const saved = await this.shares.revoke(existing.id, now, tx);

        await this.outbox.enqueue(
          {
            eventId: this.generateId(),
            eventType: SHARING_EVENT_TYPES.REVOKED,
            correlationId: context.requestId,
            occurredAt: now,
            payload: {
              shareId: saved.id,
              resourceType: saved.resourceType,
              resourceId: saved.resourceId,
              ownerId: saved.ownerId,
              recipientUserId: saved.recipientUserId,
              revokedAt: now.toISOString(),
            },
          },
          tx,
        );

        return saved;
      },
      { isolationLevel: 'ReadCommitted' },
    );

    return toShareView(revoked, now);
  }

  async resolvePublicShare(
    input: ResolvePublicShareBody,
    actorUserId: string | null = null,
  ): Promise<PublicShareResolutionView> {
    const now = this.clock();
    const normalizedActorId = actorUserId ? actorUserId.toLowerCase() : null;
    const tokenHash = hashShareToken(input.shareToken);

    const outcome = await this.transact<
      | { kind: 'allowed'; data: PublicShareResolutionView }
      | { kind: 'not_found' | 'expired' }
    >(
      async (tx) => {
        const share = await this.shares.findByTokenHash(tokenHash, tx);
        if (!share) {
          return { kind: 'not_found' };
        }

        if (
          (input.resourceType !== undefined && share.resourceType !== input.resourceType) ||
          (input.resourceId !== undefined && share.resourceId !== input.resourceId)
        ) {
          return { kind: 'not_found' };
        }

        const tombstoned = await this.processedEvents.hasDeletionTombstone(
          share.resourceType,
          share.resourceId,
          tx,
        );

        if (share.revokedAt !== null || tombstoned) {
          await this.shares.recordAccessAudit(
            {
              id: this.generateId(),
              shareId: share.id,
              resourceType: share.resourceType,
              resourceId: share.resourceId,
              actorUserId: normalizedActorId,
              grantedBy: null,
              allowed: false,
              permissionGranted: null,
              requiredPermission: 'VIEW',
              createdAt: now,
            },
            tx,
          );
          return { kind: 'not_found' };
        }

        if (share.expiresAt !== null && share.expiresAt <= now) {
          await this.shares.recordAccessAudit(
            {
              id: this.generateId(),
              shareId: share.id,
              resourceType: share.resourceType,
              resourceId: share.resourceId,
              actorUserId: normalizedActorId,
              grantedBy: null,
              allowed: false,
              permissionGranted: null,
              requiredPermission: 'VIEW',
              createdAt: now,
            },
            tx,
          );
          return { kind: 'expired' };
        }

        await this.shares.recordAccessAudit(
          {
            id: this.generateId(),
            shareId: share.id,
            resourceType: share.resourceType,
            resourceId: share.resourceId,
            actorUserId: normalizedActorId,
            grantedBy: 'PUBLIC_LINK',
            allowed: true,
            permissionGranted: share.permission,
            requiredPermission: 'VIEW',
            createdAt: now,
          },
          tx,
        );

        return {
          kind: 'allowed',
          data: {
            shareId: share.id,
            resourceType: share.resourceType,
            resourceId: share.resourceId,
            ownerId: share.ownerId,
            permission: share.permission,
            isPublic: true,
            expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
          },
        };
      },
      { isolationLevel: 'ReadCommitted' },
    );

    switch (outcome.kind) {
      case 'not_found':
        throw Errors.notFound('Share link was not found.');
      case 'expired':
        throw Errors.shareExpired('Share link has expired.');
      case 'allowed':
        return outcome.data;
    }
  }

  /**
   * Evaluate effective share access for an authenticated caller and/or public shareToken.
   *
   * Note: Resource ownership is evaluated by the owning Album/Media service in its own
   * database prior to calling this endpoint; this check evaluates share grants only.
   */
  async checkAccess(
    actorUserId: string | null,
    input: AccessCheckBody,
  ): Promise<AccessCheckResult> {
    const now = this.clock();
    const normalizedActorId = actorUserId ? actorUserId.toLowerCase() : null;
    const tokenHash = input.shareToken ? hashShareToken(input.shareToken) : null;

    return this.transact(
      async (tx) => {
        const tombstoned = await this.processedEvents.hasDeletionTombstone(
          input.resourceType,
          input.resourceId,
          tx,
        );
        if (tombstoned) {
          await this.shares.recordAccessAudit(
            {
              id: this.generateId(),
              shareId: null,
              resourceType: input.resourceType,
              resourceId: input.resourceId,
              actorUserId: normalizedActorId,
              grantedBy: null,
              allowed: false,
              permissionGranted: null,
              requiredPermission: input.requiredPermission,
              createdAt: now,
            },
            tx,
          );
          return {
            allowed: false,
            effectivePermission: null,
            requiredPermission: input.requiredPermission,
            grantedBy: null,
            shareId: null,
            reason: 'TARGET_DELETED',
          };
        }

        const userGrant =
          normalizedActorId !== null
            ? await this.shares.findActiveUserGrant(
                input.resourceType,
                input.resourceId,
                normalizedActorId,
                now,
                tx,
              )
            : null;

        let activePublicGrant: Share | null = null;
        let sawExpiredPublicToken = false;

        if (tokenHash !== null) {
          const publicCandidate = await this.shares.findByTokenHash(tokenHash, tx);
          if (
            publicCandidate &&
            publicCandidate.resourceType === input.resourceType &&
            publicCandidate.resourceId === input.resourceId &&
            publicCandidate.revokedAt === null
          ) {
            if (publicCandidate.expiresAt !== null && publicCandidate.expiresAt <= now) {
              sawExpiredPublicToken = true;
            } else {
              activePublicGrant = publicCandidate;
            }
          }
        }

        let winningShare: Share | null = userGrant;
        if (activePublicGrant) {
          if (
            !winningShare ||
            permissionRank(activePublicGrant.permission) >
              permissionRank(winningShare.permission)
          ) {
            winningShare = activePublicGrant;
          }
        }

        const effectivePermission = winningShare ? winningShare.permission : null;
        const allowed =
          effectivePermission !== null &&
          hasRequiredPermission(effectivePermission, input.requiredPermission);

        const userGrantSatisfies =
          userGrant !== null &&
          hasRequiredPermission(userGrant.permission, input.requiredPermission);
        const publicGrantSatisfies =
          activePublicGrant !== null &&
          hasRequiredPermission(activePublicGrant.permission, input.requiredPermission);

        let grantedBy: ShareGrantSource | null = null;
        if (allowed) {
          if (userGrantSatisfies && publicGrantSatisfies) {
            grantedBy = 'BOTH';
          } else if (winningShare === activePublicGrant) {
            grantedBy = 'PUBLIC_LINK';
          } else if (winningShare === userGrant) {
            grantedBy = 'USER_SHARE';
          }
        }

        let reason: AccessDeniedReason | undefined;
        if (!allowed) {
          if (effectivePermission !== null) {
            reason = 'INSUFFICIENT_PERMISSION';
          } else if (sawExpiredPublicToken) {
            reason = 'SHARE_EXPIRED';
          } else {
            reason = 'NO_ACTIVE_SHARE';
          }
        }

        await this.shares.recordAccessAudit(
          {
            id: this.generateId(),
            shareId: winningShare ? winningShare.id : null,
            resourceType: input.resourceType,
            resourceId: input.resourceId,
            actorUserId: normalizedActorId,
            grantedBy,
            allowed,
            permissionGranted: effectivePermission,
            requiredPermission: input.requiredPermission,
            createdAt: now,
          },
          tx,
        );

        return {
          allowed,
          effectivePermission,
          requiredPermission: input.requiredPermission,
          grantedBy,
          shareId: winningShare ? winningShare.id : null,
          ...(reason !== undefined ? { reason } : {}),
        };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}

export const sharingService = new SharingService();
