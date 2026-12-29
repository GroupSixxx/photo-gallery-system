import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { toUtcDateBucket } from '../../src/events/reporting-events.schema';
import type { ReportingRepository } from '../../src/repositories/reporting.repository';
import { ReportingService } from '../../src/services/reporting.service';

function makeEvent(eventType: string, data: Record<string, unknown>, version = 1) {
  return Buffer.from(
    JSON.stringify({
      eventId: randomUUID(),
      eventType,
      occurredAt: '2026-12-22T09:00:00.000Z',
      service: 'test-producer',
      version,
      data,
    }),
  );
}

describe('ReportingService', () => {
  it('applies valid domain events and handles duplicate ack cleanly', async () => {
    const repo = {
      applyEvent: vi.fn().mockResolvedValueOnce('applied').mockResolvedValueOnce('duplicate'),
      getUserSummary: vi.fn(),
      listDailyActivity: vi.fn(),
      getStorageBreakdown: vi.fn(),
    } as unknown as ReportingRepository;

    const service = new ReportingService({ repository: repo });
    const evt = makeEvent('media.uploaded', {
      mediaId: randomUUID(),
      ownerId: randomUUID(),
      mimeType: 'image/webp',
      sizeBytes: 2048,
      uploadedAt: '2026-12-22T09:00:00.000Z',
    });

    expect(await service.ingestEvent(evt, 0, 5)).toEqual({ action: 'ack', status: 'applied' });
    expect(await service.ingestEvent(evt, 0, 5)).toEqual({ action: 'ack', status: 'duplicate' });
  });

  it('ignores unknown v1 events on wildcard bindings safely', async () => {
    const repo = { applyEvent: vi.fn() } as unknown as ReportingRepository;
    const service = new ReportingService({ repository: repo });
    const evt = makeEvent('auth.user.unknown_future', { userId: randomUUID() });
    expect(await service.ingestEvent(evt, 0, 5)).toEqual({ action: 'ack', status: 'ignored' });
    expect(repo.applyEvent).not.toHaveBeenCalled();
  });

  it('routes malformed JSON and unsupported event versions to DLQ', async () => {
    const repo = { applyEvent: vi.fn() } as unknown as ReportingRepository;
    const service = new ReportingService({ repository: repo });
    expect(await service.ingestEvent(Buffer.from('{bad'), 0, 5)).toMatchObject({
      action: 'dlq',
      reasonCode: 'INVALID_JSON',
    });
    expect(
      await service.ingestEvent(makeEvent('media.uploaded', {}, 2), 0, 5),
    ).toMatchObject({ action: 'dlq', reasonCode: 'INVALID_EVENT' });
  });

  it('retries DB errors up to maxRetries then sends to DLQ', async () => {
    const repo = {
      applyEvent: vi.fn().mockRejectedValue(new Error('DB transient error')),
    } as unknown as ReportingRepository;
    const service = new ReportingService({ repository: repo });
    const evt = makeEvent('album.created', {
      albumId: randomUUID(),
      ownerId: randomUUID(),
      createdAt: '2026-12-22T09:00:00.000Z',
    });

    expect(await service.ingestEvent(evt, 0, 3)).toMatchObject({ action: 'retry' });
    expect(await service.ingestEvent(evt, 3, 3)).toMatchObject({ action: 'dlq' });
  });

  it('formats UTC date buckets cleanly', () => {
    expect(toUtcDateBucket('2026-12-22T23:59:59.000Z')).toBe('2026-12-22');
  });
});
