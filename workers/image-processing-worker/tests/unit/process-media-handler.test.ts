import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { MediaCallbackClient } from '../../src/clients/media-callback.client';
import { handleMediaProcessingMessage } from '../../src/handlers/process-media.handler';
import type { WorkerStorage } from '../../src/storage/minio.storage';
import { ProcessingError } from '../../src/utils/errors';

function makeEvent(overrides: Record<string, unknown> = {}) {
  const ownerId = randomUUID();
  const mediaId = randomUUID();
  const occurredAt = '2026-12-21T12:00:00.000Z';
  return {
    ownerId,
    mediaId,
    body: Buffer.from(
      JSON.stringify({
        eventId: randomUUID(),
        eventType: 'media.processing_requested',
        occurredAt,
        service: 'media-service',
        version: 1,
        correlationId: 'req-12345678',
        data: {
          mediaId,
          ownerId,
          originalObjectKey: `originals/${ownerId}/${mediaId}/original.jpg`,
          requestedVariants: ['thumbnail', 'display'],
          requestedAt: occurredAt,
        },
        ...overrides,
      }),
    ),
  };
}

const imageOptions = {
  maxBytes: 1024 * 1024,
  maxPixels: 16_000_000,
  thumbnailMaxEdge: 320,
  thumbnailQuality: 80,
  displayMaxEdge: 1600,
  displayQuality: 82,
};

function makeMocks() {
  const storage: WorkerStorage = {
    getOriginalBuffer: vi.fn().mockResolvedValue(Buffer.from('fake-img')),
    putVariant: vi.fn().mockResolvedValue(undefined),
  };
  const callbackClient: MediaCallbackClient = {
    reportCompleted: vi.fn().mockResolvedValue(undefined),
    reportFailed: vi.fn().mockResolvedValue(undefined),
  };
  const processor = vi.fn().mockResolvedValue([
    { variant: 'thumbnail', buffer: Buffer.from('t'), mimeType: 'image/webp', width: 320, height: 240, sizeBytes: 1 },
    { variant: 'display', buffer: Buffer.from('d'), mimeType: 'image/webp', width: 1600, height: 1200, sizeBytes: 1 },
  ]);
  return { storage, callbackClient, processor };
}

describe('handleMediaProcessingMessage', () => {
  it('downloads original, uploads deterministic variants, callbacks COMPLETED, and acks', async () => {
    const evt = makeEvent();
    const { storage, callbackClient, processor } = makeMocks();

    const result = await handleMediaProcessingMessage(evt.body, 0, {
      storage,
      callbackClient,
      processor,
      imageOptions,
      maxRetries: 5,
    });

    expect(result).toEqual({ action: 'ack' });
    expect(storage.putVariant).toHaveBeenCalledTimes(2);
    expect(storage.putVariant).toHaveBeenCalledWith(
      expect.objectContaining({
        key: `variants/${evt.ownerId}/${evt.mediaId}/thumbnail.webp`,
        contentType: 'image/webp',
      }),
    );
    expect(callbackClient.reportCompleted).toHaveBeenCalledTimes(1);
    expect(callbackClient.reportFailed).not.toHaveBeenCalled();
  });

  it('sends invalid JSON and invalid event envelopes straight to DLQ', async () => {
    const { storage, callbackClient } = makeMocks();

    expect(
      await handleMediaProcessingMessage(Buffer.from('{bad'), 0, {
        storage,
        callbackClient,
        imageOptions,
        maxRetries: 5,
      }),
    ).toMatchObject({ action: 'dlq', reasonCode: 'INVALID_EVENT' });

    const badVersion = makeEvent({ version: 2 });
    expect(
      await handleMediaProcessingMessage(badVersion.body, 0, {
        storage,
        callbackClient,
        imageOptions,
        maxRetries: 5,
      }),
    ).toMatchObject({ action: 'dlq', reasonCode: 'INVALID_EVENT' });
  });

  it('reports FAILED and acks on permanent image errors without retrying', async () => {
    const evt = makeEvent();
    const { storage, callbackClient } = makeMocks();
    const processor = vi
      .fn()
      .mockRejectedValue(new ProcessingError('IMAGE_CORRUPT', 'Bad bytes', false));

    const result = await handleMediaProcessingMessage(evt.body, 0, {
      storage,
      callbackClient,
      processor,
      imageOptions,
      maxRetries: 5,
    });

    expect(result).toEqual({ action: 'ack' });
    expect(callbackClient.reportFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        mediaId: evt.mediaId,
        errorCode: 'IMAGE_CORRUPT',
        retryable: false,
      }),
    );
  });

  it('retries transient errors and DLQs + reports FAILED once retries are exhausted', async () => {
    const evt = makeEvent();
    const { storage, callbackClient } = makeMocks();
    (storage.getOriginalBuffer as ReturnType<typeof vi.fn>).mockRejectedValue(
      new ProcessingError('STORAGE_UNAVAILABLE', 'MinIO down', true),
    );

    const retryDecision = await handleMediaProcessingMessage(evt.body, 1, {
      storage,
      callbackClient,
      imageOptions,
      maxRetries: 3,
    });
    expect(retryDecision).toMatchObject({ action: 'retry', reasonCode: 'STORAGE_UNAVAILABLE' });
    expect(callbackClient.reportFailed).not.toHaveBeenCalled();

    const dlqDecision = await handleMediaProcessingMessage(evt.body, 3, {
      storage,
      callbackClient,
      imageOptions,
      maxRetries: 3,
    });
    expect(dlqDecision).toMatchObject({ action: 'dlq', reasonCode: 'STORAGE_UNAVAILABLE' });
    expect(callbackClient.reportFailed).toHaveBeenCalledTimes(1);
  });

  it('rejects path-traversal originalObjectKey and sends to DLQ', async () => {
    const ownerId = randomUUID();
    const mediaId = randomUUID();
    const body = Buffer.from(
      JSON.stringify({
        eventId: randomUUID(),
        eventType: 'media.processing_requested',
        occurredAt: '2026-12-21T12:00:00.000Z',
        service: 'media-service',
        version: 1,
        data: {
          mediaId,
          ownerId,
          originalObjectKey: `originals/${ownerId}/${mediaId}/../../secret.jpg`,
          requestedVariants: ['thumbnail'],
          requestedAt: '2026-12-21T12:00:00.000Z',
        },
      }),
    );
    const { storage, callbackClient } = makeMocks();

    const decision = await handleMediaProcessingMessage(body, 0, {
      storage,
      callbackClient,
      imageOptions,
      maxRetries: 5,
    });
    expect(decision).toMatchObject({ action: 'dlq', reasonCode: 'INVALID_OBJECT_KEY' });
    expect(storage.getOriginalBuffer).not.toHaveBeenCalled();
  });
});
