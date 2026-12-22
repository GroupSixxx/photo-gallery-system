import { describe, expect, it } from 'vitest';
import {
  isDuplicateActiveUserShareViolation,
  isProcessedTargetEventDuplicateViolation,
} from '../../src/utils/prisma-errors';

describe('Prisma error classification helpers', () => {
  it('detects P2002 duplicate active user share constraint violation', () => {
    expect(
      isDuplicateActiveUserShareViolation({
        code: 'P2002',
        meta: { target: ['uq_shares_active_user_grant'] },
      }),
    ).toBe(true);

    expect(
      isDuplicateActiveUserShareViolation({
        code: 'P2002',
        meta: {
          modelName: 'Share',
          target: ['resource_type', 'resource_id', 'recipient_user_id'],
        },
      }),
    ).toBe(true);

    expect(
      isDuplicateActiveUserShareViolation({
        code: 'P2025',
        meta: { target: ['uq_shares_active_user_grant'] },
      }),
    ).toBe(false);
  });

  it('detects P2002 duplicate processed_target_events violations', () => {
    expect(
      isProcessedTargetEventDuplicateViolation({
        code: 'P2002',
        meta: { modelName: 'ProcessedTargetEvent', target: ['event_id'] },
      }),
    ).toBe(true);

    expect(
      isProcessedTargetEventDuplicateViolation({
        code: 'P2002',
        meta: { modelName: 'ProcessedTargetEvent', target: ['eventId'] },
      }),
    ).toBe(true);

    expect(isProcessedTargetEventDuplicateViolation(new Error('other'))).toBe(false);
  });
});
