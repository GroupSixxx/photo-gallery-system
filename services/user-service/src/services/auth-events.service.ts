import type { Prisma } from '@prisma/client';
import { AUTH_EVENT_TYPES } from '../events/auth-events';
import {
  parseAuthEventMessage,
  type SupportedAuthEvent,
} from '../events/auth-events.schema';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { authUserProjectionRepository } from '../repositories/auth-user-projection.repository';
import { processedAuthEventRepository } from '../repositories/processed-auth-event.repository';
import { isProcessedAuthEventDuplicateViolation } from '../utils/prisma-errors';

export type AuthEventDecision =
  | { action: 'ack'; status: 'applied' | 'duplicate' | 'ignored' }
  | { action: 'retry'; reasonCode: string }
  | { action: 'dlq'; reasonCode: string };

type TransactionRunner = <T>(
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>;

export type ProcessedEventsRepository = Pick<typeof processedAuthEventRepository, 'record'>;
export type ProjectionRepository = Pick<
  typeof authUserProjectionRepository,
  'upsertFromRegistration' | 'markEmailVerified'
>;

export interface AuthEventsServiceDependencies {
  transact?: TransactionRunner;
  processedEvents?: ProcessedEventsRepository;
  projections?: ProjectionRepository;
  log?: Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;
}

const defaultTransact: TransactionRunner = (callback) => prisma.$transaction(callback);

/**
 * Applies Auth Service domain events to the read-only Auth projection.
 *
 * Only `auth.user.registered` and `auth.user.email_verified` mutate state.
 * Each mutation records the event in `processed_auth_events` and updates
 * `auth_user_projections` in the same Prisma transaction. Profile and
 * preference rows are intentionally not created here (Part 1 keeps those
 * lazy).
 */
export class AuthEventsService {
  private readonly transact: TransactionRunner;
  private readonly processedEvents: ProcessedEventsRepository;
  private readonly projections: ProjectionRepository;
  private readonly log: Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;

  constructor(dependencies: AuthEventsServiceDependencies = {}) {
    this.transact = dependencies.transact ?? defaultTransact;
    this.processedEvents = dependencies.processedEvents ?? processedAuthEventRepository;
    this.projections = dependencies.projections ?? authUserProjectionRepository;
    this.log = dependencies.log ?? logger;
  }

  async ingestEvent(
    rawBody: Buffer,
    retryCount: number,
    maxRetries: number,
  ): Promise<AuthEventDecision> {
    const parsed = parseAuthEventMessage(rawBody);

    if (parsed.kind === 'invalid') {
      this.log.warn('Rejecting invalid Auth event message', {
        reasonCode: parsed.reasonCode,
        retryCount,
      });
      return { action: 'dlq', reasonCode: parsed.reasonCode };
    }

    if (parsed.kind === 'ignored') {
      this.log.info('Ignoring unsupported Auth event', {
        eventId: parsed.eventId,
        eventType: parsed.eventType,
      });
      return { action: 'ack', status: 'ignored' };
    }

    try {
      const status = await this.applySupportedEvent(parsed.event);
      this.log.debug('Processed Auth event', {
        eventId: parsed.event.eventId,
        eventType: parsed.event.eventType,
        status,
      });
      return { action: 'ack', status };
    } catch (error) {
      this.log.error('Failed to apply Auth event projection', {
        eventId: parsed.event.eventId,
        eventType: parsed.event.eventType,
        retryCount,
        reason: error instanceof Error ? error.message : 'unknown',
      });
      if (retryCount >= maxRetries) {
        return { action: 'dlq', reasonCode: 'PROJECTION_DB_ERROR' };
      }
      return { action: 'retry', reasonCode: 'PROJECTION_DB_ERROR' };
    }
  }

  private async applySupportedEvent(
    event: SupportedAuthEvent,
  ): Promise<'applied' | 'duplicate'> {
    try {
      await this.transact(async (tx) => {
        await this.processedEvents.record(
          {
            eventId: event.eventId,
            eventType: event.eventType,
            eventVersion: event.version,
            userId: event.data.userId,
          },
          tx,
        );

        switch (event.eventType) {
          case AUTH_EVENT_TYPES.USER_REGISTERED:
            await this.projections.upsertFromRegistration(
              {
                userId: event.data.userId,
                email: event.data.email,
                registeredAt: new Date(event.data.registeredAt),
              },
              tx,
            );
            break;
          case AUTH_EVENT_TYPES.EMAIL_VERIFIED:
            await this.projections.markEmailVerified(
              {
                userId: event.data.userId,
                email: event.data.email,
                verifiedAt: new Date(event.data.verifiedAt),
              },
              tx,
            );
            break;
        }
      });
      return 'applied';
    } catch (error) {
      if (isProcessedAuthEventDuplicateViolation(error)) {
        return 'duplicate';
      }
      throw error;
    }
  }
}

export const authEventsService = new AuthEventsService();
