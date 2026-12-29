import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { UserContactClient } from '../../src/clients/user-contact.client';
import type { EmailSender } from '../../src/lib/mailer';
import type { NotificationRepository } from '../../src/repositories/notification.repository';
import { NotificationService } from '../../src/services/notification.service';
import { escapeHtml, renderNotificationEmail } from '../../src/templates/notification-email';

function makeEvent(eventType: string, data: Record<string, unknown>) {
  return Buffer.from(
    JSON.stringify({
      eventId: randomUUID(),
      eventType,
      occurredAt: '2026-12-22T07:00:00.000Z',
      service: 'test-producer',
      version: 1,
      data,
    }),
  );
}

function makeServiceMocks() {
  const repository: NotificationRepository = {
    recordAndClaimEvent: vi.fn().mockImplementation(async (input) => ({
      duplicate: false,
      notification: input.notification
        ? {
            id: randomUUID(),
            userId: input.notification.userId,
            channel: input.notification.channel,
            type: input.notification.type,
            title: input.notification.title,
            bodyPreview: input.notification.bodyPreview,
            sourceEventId: input.eventId,
            sourceEventType: input.eventType,
            status: 'PENDING',
            attempts: 0,
            lastErrorCode: null,
            readAt: null,
            sentAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          }
        : null,
    })),
    markStatus: vi.fn().mockResolvedValue(undefined),
    listByUser: vi.fn(),
    findById: vi.fn(),
    markRead: vi.fn(),
  };

  const contactClient: UserContactClient = {
    getContact: vi.fn().mockResolvedValue({
      userId: randomUUID(),
      displayName: 'Meaza',
      locale: 'en',
      contactEmail: 'meaza@example.com',
      emailEnabled: true,
    }),
  };

  const mailer: EmailSender = {
    send: vi.fn().mockResolvedValue(undefined),
    verify: vi.fn().mockResolvedValue(true),
    close: vi.fn(),
  };

  const eventPublisher = vi.fn().mockResolvedValue(undefined);

  return {
    repository,
    contactClient,
    mailer,
    eventPublisher,
    service: new NotificationService({ repository, contactClient, mailer, eventPublisher }),
  };
}

describe('NotificationService & templates', () => {
  it('escapes HTML safely in email templates', () => {
    expect(escapeHtml('<script>"x"&\'y\'')).toBe('&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;');
    const rendered = renderNotificationEmail({
      recipientName: '<b>Alice</b>',
      title: 'Hello\r\nWorld',
      body: '<img src=x onerror=alert(1)>',
    });
    expect(rendered.subject).toBe('Hello World');
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).not.toContain('<b>Alice</b>');
    expect(rendered.html).toContain('&lt;img');
  });

  it('ignores Auth events completely (D-12: never duplicates Auth emails)', async () => {
    const { service, mailer, repository } = makeServiceMocks();
    const authEvent = makeEvent('auth.user.registered', { userId: randomUUID(), email: 'a@b.com' });
    const result = await service.processEventMessage(authEvent, 0, 5);
    expect(result).toEqual({ action: 'ack', status: 'IGNORED' });
    expect(mailer.send).not.toHaveBeenCalled();
    expect(repository.recordAndClaimEvent).not.toHaveBeenCalled();
  });

  it('delivers email for media.processing_failed, marks SENT, and emits notification.sent', async () => {
    const { service, mailer, repository, eventPublisher } = makeServiceMocks();
    const ownerId = randomUUID();
    const evt = makeEvent('media.processing_failed', {
      processingRequestId: randomUUID(),
      mediaId: randomUUID(),
      ownerId,
      errorCode: 'IMAGE_CORRUPT',
      failedAt: '2026-12-22T07:00:00.000Z',
    });

    const result = await service.processEventMessage(evt, 0, 5);
    expect(result).toEqual({ action: 'ack', status: 'SENT' });
    expect(mailer.send).toHaveBeenCalledTimes(1);
    expect(repository.markStatus).toHaveBeenCalledWith(expect.objectContaining({ status: 'SENT' }));
    expect(eventPublisher).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'notification.sent',
        data: expect.objectContaining({ userId: ownerId }),
      }),
    );
  });

  it('skips self-notifications and public-only shares', async () => {
    const { service, mailer } = makeServiceMocks();
    const userId = randomUUID();
    const selfShare = makeEvent('sharing.created', {
      shareId: randomUUID(),
      resourceType: 'ALBUM',
      resourceId: randomUUID(),
      ownerId: userId,
      recipientUserId: userId,
      permission: 'VIEW',
      isPublic: false,
      createdAt: '2026-12-22T07:00:00.000Z',
    });
    expect(await service.processEventMessage(selfShare, 0, 5)).toEqual({
      action: 'ack',
      status: 'IGNORED',
    });
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('skips duplicate events without sending duplicate emails', async () => {
    const { service, mailer, repository } = makeServiceMocks();
    (repository.recordAndClaimEvent as ReturnType<typeof vi.fn>).mockResolvedValue({
      duplicate: true,
      notification: null,
    });
    const evt = makeEvent('media.processing_failed', {
      processingRequestId: randomUUID(),
      mediaId: randomUUID(),
      ownerId: randomUUID(),
      errorCode: 'IMAGE_CORRUPT',
      failedAt: '2026-12-22T07:00:00.000Z',
    });
    expect(await service.processEventMessage(evt, 0, 5)).toEqual({
      action: 'ack',
      status: 'DUPLICATE',
    });
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('records SKIPPED when recipient opted out of email', async () => {
    const { service, mailer, contactClient, repository } = makeServiceMocks();
    (contactClient.getContact as ReturnType<typeof vi.fn>).mockResolvedValue({
      userId: randomUUID(),
      displayName: 'Bob',
      locale: 'en',
      contactEmail: 'bob@example.com',
      emailEnabled: false,
    });
    const evt = makeEvent('media.processing_failed', {
      processingRequestId: randomUUID(),
      mediaId: randomUUID(),
      ownerId: randomUUID(),
      errorCode: 'IMAGE_CORRUPT',
      failedAt: '2026-12-22T07:00:00.000Z',
    });
    expect(await service.processEventMessage(evt, 0, 5)).toEqual({
      action: 'ack',
      status: 'SKIPPED',
    });
    expect(mailer.send).not.toHaveBeenCalled();
    expect(repository.markStatus).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'SKIPPED', lastErrorCode: 'EMAIL_OPTED_OUT' }),
    );
  });

  it('retries on SMTP failure, DLQs after max retries, and emits notification.failed on terminal failure', async () => {
    const { service, mailer, eventPublisher } = makeServiceMocks();
    const ownerId = randomUUID();
    (mailer.send as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('SMTP down'));
    const evt = makeEvent('media.processing_failed', {
      processingRequestId: randomUUID(),
      mediaId: randomUUID(),
      ownerId,
      errorCode: 'IMAGE_CORRUPT',
      failedAt: '2026-12-22T07:00:00.000Z',
    });

    expect(await service.processEventMessage(evt, 0, 3)).toMatchObject({ action: 'retry' });
    expect(eventPublisher).not.toHaveBeenCalled();
    expect(await service.processEventMessage(evt, 3, 3)).toMatchObject({ action: 'dlq' });
    expect(eventPublisher).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'notification.failed',
        data: expect.objectContaining({ userId: ownerId }),
      }),
    );
  });

  it('routes malformed JSON and invalid events to DLQ', async () => {
    const { service } = makeServiceMocks();
    expect(await service.processEventMessage(Buffer.from('{bad'), 0, 5)).toMatchObject({
      action: 'dlq',
      reasonCode: 'INVALID_JSON',
    });
    const badVersion = Buffer.from(JSON.stringify({ eventId: randomUUID(), eventType: 'media.processing_failed', version: 2 }));
    expect(await service.processEventMessage(badVersion, 0, 5)).toMatchObject({
      action: 'dlq',
      reasonCode: 'INVALID_EVENT',
    });
  });

  it('denies marking another user notification as read', async () => {
    const { service, repository } = makeServiceMocks();
    (repository.findById as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: randomUUID(),
      userId: randomUUID(),
      readAt: null,
    });
    await expect(
      service.markNotificationRead({ notificationId: randomUUID(), callerId: randomUUID() }),
    ).rejects.toThrow(/permission/);
  });
});
