import { describe, expect, it } from 'vitest';
import { isProcessedTargetEventDuplicateViolation } from '../../src/utils/prisma-errors';

describe('isProcessedTargetEventDuplicateViolation', () => {
  it('matches only ProcessedTargetEvent primary-key P2002 violations', () => {
    expect(
      isProcessedTargetEventDuplicateViolation({
        code: 'P2002',
        meta: { modelName: 'ProcessedTargetEvent', target: ['event_id'] },
      }),
    ).toBe(true);

    expect(
      isProcessedTargetEventDuplicateViolation({
        code: 'P2002',
        meta: { modelName: 'ProcessedTargetEvent', target: 'processed_target_events_pkey' },
      }),
    ).toBe(true);

    expect(
      isProcessedTargetEventDuplicateViolation({
        code: 'P2002',
        meta: { modelName: 'Comment', target: ['id'] },
      }),
    ).toBe(false);

    expect(isProcessedTargetEventDuplicateViolation({ code: 'P2025' })).toBe(false);
  });
});
