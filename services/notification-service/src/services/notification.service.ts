import { randomUUID } from 'node:crypto';
import type { Notification } from '@prisma/client';
import { userContactClient, type UserContactClient } from '../clients/user-contact.client';
import {
  buildNotificationIntent,
  supportedNotificationEventSchema,
} from '../events/domain-events.schema';
import { logger } from '../lib/logger';
import { emailSender, type EmailSender } from '../lib/mailer';
import {
  notificationRepository,
  type NotificationRepository,
} from '../repositories/notification.repository';
import { renderNotificationEmail } from '../templates/notification-email';
import { Errors } from '../utils/errors';

export interface NotificationDto {
  notificationId: string;
  userId: string;
  channel: string;
  type: string;
  title: string;
  bodyPreview: string;
  sourceEventId: string;
  sourceEventType: string;
  status: string;
  readAt: string | null;
  sentAt: string | null;
  createdAt: string;
}

export function toNotificationDto(row: Notification): NotificationDto {
  return {
    notificationId: row.id,
    userId: row.userId,
    channel: row.channel,
    type: row.type,
    title: row.title,
    bodyPreview: row.bodyPreview,
    sourceEventId: row.sourceEventId,
    sourceEventType: row.sourceEventType,
    status: row.status,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    sentAt: row.sentAt ? row.sentAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export type EventHandlingDecision =
  | { action: 'ack'; status: 'SENT' | 'SKIPPED' | 'DUPLICATE' | 'IGNORED' }
  | { action: 'retry'; reasonCode: string }
  | { action: 'dlq'; reasonCode: string };

export type NotificationLifecycleEvent =
  | {
      eventId: string;
      eventType: 'notification.sent';
      occurredAt: string;
      service: 'notification-service';
      version: 1;
      correlationId?: string;
      data: { userId: string; notificationId: string; sentAt: string };
    }
  | {
      eventId: string;
      eventType: 'notification.failed';
      occurredAt: string;
      service: 'notification-service';
      version: 1;
      correlationId?: string;
      data: { userId: string; notificationId: string; errorCode: string; failedAt: string };
    };

export type NotificationEventPublisher = (event: NotificationLifecycleEvent) => Promise<void>;

export class NotificationService {
  private readonly repository: NotificationRepository;
  private readonly contactClient: UserContactClient;
  private readonly mailer: EmailSender;
  private eventPublisher: NotificationEventPublisher | null;

  constructor(deps: {
    repository?: NotificationRepository;
    contactClient?: UserContactClient;
    mailer?: EmailSender;
    eventPublisher?: NotificationEventPublisher;
  } = {}) {
    this.repository = deps.repository ?? notificationRepository;
    this.contactClient = deps.contactClient ?? userContactClient;
    this.mailer = deps.mailer ?? emailSender;
    this.eventPublisher = deps.eventPublisher ?? null;
  }

  setEventPublisher(publisher: NotificationEventPublisher | null): void {
    this.eventPublisher = publisher;
  }

  private async emitLifecycleEvent(event: NotificationLifecycleEvent): Promise<void> {
    if (!this.eventPublisher) {
      return;
    }
    try {
      await this.eventPublisher(event);
    } catch (error) {
      logger.warn('Failed to publish notification lifecycle event', {
        eventType: event.eventType,
        notificationId: event.data.notificationId,
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  async processEventMessage(
    rawBody: Buffer,
    retryCount: number,
    maxRetries: number,
  ): Promise<EventHandlingDecision> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return { action: 'dlq', reasonCode: 'INVALID_JSON' };
    }

    // Never duplicate Auth-owned credential emails even if mistakenly routed here.
    if (
      typeof parsedJson === 'object' &&
      parsedJson !== null &&
      typeof (parsedJson as { eventType?: unknown }).eventType === 'string' &&
      (parsedJson as { eventType: string }).eventType.startsWith('auth.')
    ) {
      return { action: 'ack', status: 'IGNORED' };
    }

    const parsed = supportedNotificationEventSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return { action: 'dlq', reasonCode: 'INVALID_EVENT' };
    }

    const intent = buildNotificationIntent(parsed.data);
    const claim = await this.repository.recordAndClaimEvent({
      eventId: parsed.data.eventId,
      eventType: parsed.data.eventType,
      isRetry: retryCount > 0,
      ...(intent
        ? {
            notification: {
              userId: intent.recipientUserId,
              channel: 'EMAIL',
              type: intent.type,
              title: intent.title,
              bodyPreview: intent.body,
            },
          }
        : {}),
    });

    if (claim.duplicate) {
      return { action: 'ack', status: 'DUPLICATE' };
    }
    if (!intent || !claim.notification) {
      return { action: 'ack', status: 'IGNORED' };
    }

    const record = claim.notification;

    try {
      const contact = await this.contactClient.getContact(
        intent.recipientUserId,
        intent.correlationId,
      );

      if (!contact || !contact.emailEnabled) {
        await this.repository.markStatus({
          id: record.id,
          status: 'SKIPPED',
          lastErrorCode: contact ? 'EMAIL_OPTED_OUT' : 'CONTACT_UNAVAILABLE',
        });
        return { action: 'ack', status: 'SKIPPED' };
      }

      const rendered = renderNotificationEmail({
        recipientName: contact.displayName,
        title: intent.title,
        body: intent.body,
      });

      await this.mailer.send({
        to: contact.contactEmail,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });

      const sentAt = new Date();
      await this.repository.markStatus({
        id: record.id,
        status: 'SENT',
        sentAt,
        lastErrorCode: null,
        incrementAttempt: true,
      });

      const sentAtIso = sentAt.toISOString();
      await this.emitLifecycleEvent({
        eventId: randomUUID(),
        eventType: 'notification.sent',
        occurredAt: sentAtIso,
        service: 'notification-service',
        version: 1,
        ...(intent.correlationId ? { correlationId: intent.correlationId } : {}),
        data: {
          userId: intent.recipientUserId,
          notificationId: record.id,
          sentAt: sentAtIso,
        },
      });

      return { action: 'ack', status: 'SENT' };
    } catch {
      const errorCode = 'SMTP_OR_CONTACT_UNAVAILABLE';
      const failedAt = new Date();
      await this.repository.markStatus({
        id: record.id,
        status: 'FAILED',
        lastErrorCode: errorCode,
        incrementAttempt: true,
      });

      if (retryCount >= maxRetries) {
        const failedAtIso = failedAt.toISOString();
        await this.emitLifecycleEvent({
          eventId: randomUUID(),
          eventType: 'notification.failed',
          occurredAt: failedAtIso,
          service: 'notification-service',
          version: 1,
          ...(intent.correlationId ? { correlationId: intent.correlationId } : {}),
          data: {
            userId: intent.recipientUserId,
            notificationId: record.id,
            errorCode,
            failedAt: failedAtIso,
          },
        });
        return { action: 'dlq', reasonCode: errorCode };
      }
      return { action: 'retry', reasonCode: errorCode };
    }
  }

  async listOwnNotifications(input: {
    userId: string;
    page: number;
    limit: number;
    unreadOnly: boolean;
  }) {
    const skip = (input.page - 1) * input.limit;
    const { items, total } = await this.repository.listByUser({
      userId: input.userId,
      unreadOnly: input.unreadOnly,
      skip,
      take: input.limit,
    });

    return {
      data: items.map(toNotificationDto),
      meta: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / input.limit),
      },
    };
  }

  async markNotificationRead(input: {
    notificationId: string;
    callerId: string;
  }): Promise<NotificationDto> {
    const existing = await this.repository.findById(input.notificationId);
    if (!existing) {
      throw Errors.notFound();
    }
    if (existing.userId !== input.callerId) {
      throw Errors.forbidden();
    }
    if (existing.readAt) {
      return toNotificationDto(existing);
    }
    const updated = await this.repository.markRead(existing.id, new Date());
    return toNotificationDto(updated);
  }
}

export const notificationService = new NotificationService();
