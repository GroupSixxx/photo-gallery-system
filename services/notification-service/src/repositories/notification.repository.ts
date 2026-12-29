import { Prisma, type Notification, type NotificationStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';

export interface NotificationRepository {
  recordAndClaimEvent(input: {
    eventId: string;
    eventType: string;
    isRetry?: boolean;
    notification?: {
      userId: string;
      channel: 'EMAIL' | 'IN_APP';
      type: string;
      title: string;
      bodyPreview: string;
    };
  }): Promise<{ duplicate: boolean; notification: Notification | null }>;
  markStatus(input: {
    id: string;
    status: NotificationStatus;
    lastErrorCode?: string | null;
    sentAt?: Date | null;
    incrementAttempt?: boolean;
  }): Promise<void>;
  listByUser(input: {
    userId: string;
    unreadOnly: boolean;
    skip: number;
    take: number;
  }): Promise<{ items: Notification[]; total: number }>;
  findById(id: string): Promise<Notification | null>;
  markRead(id: string, readAt: Date): Promise<Notification>;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export const notificationRepository: NotificationRepository = {
  async recordAndClaimEvent(input) {
    try {
      return await prisma.$transaction(async (tx) => {
        const already = await tx.processedEvent.findUnique({
          where: { eventId: input.eventId },
        });

        if (already) {
          if (input.isRetry && input.notification) {
            const existing = await tx.notification.findUnique({
              where: {
                sourceEventId_userId_channel: {
                  sourceEventId: input.eventId,
                  userId: input.notification.userId,
                  channel: input.notification.channel,
                },
              },
            });
            if (existing && existing.status === 'FAILED') {
              return { duplicate: false, notification: existing };
            }
          }
          return { duplicate: true, notification: null };
        }

        await tx.processedEvent.create({
          data: {
            eventId: input.eventId,
            eventType: input.eventType,
          },
        });

        if (!input.notification) {
          return { duplicate: false, notification: null };
        }

        const created = await tx.notification.create({
          data: {
            userId: input.notification.userId,
            channel: input.notification.channel,
            type: input.notification.type,
            title: input.notification.title.slice(0, 200),
            bodyPreview: input.notification.bodyPreview.slice(0, 500),
            sourceEventId: input.eventId,
            sourceEventType: input.eventType,
            status: 'PENDING',
          },
        });

        return { duplicate: false, notification: created };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return { duplicate: true, notification: null };
      }
      throw error;
    }
  },

  async markStatus(input): Promise<void> {
    await prisma.notification.update({
      where: { id: input.id },
      data: {
        status: input.status,
        ...(input.lastErrorCode !== undefined ? { lastErrorCode: input.lastErrorCode } : {}),
        ...(input.sentAt !== undefined ? { sentAt: input.sentAt } : {}),
        ...(input.incrementAttempt ? { attempts: { increment: 1 } } : {}),
      },
    });
  },

  async listByUser({ userId, unreadOnly, skip, take }) {
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(unreadOnly ? { readAt: null } : {}),
    };
    const [items, total] = await prisma.$transaction([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.notification.count({ where }),
    ]);
    return { items, total };
  },

  async findById(id) {
    return prisma.notification.findUnique({ where: { id } });
  },

  async markRead(id, readAt) {
    return prisma.notification.update({
      where: { id },
      data: { readAt },
    });
  },
};
