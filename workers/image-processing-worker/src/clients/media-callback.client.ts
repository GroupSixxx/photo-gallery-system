import { config } from '../config';
import type { RequestedVariant } from '../events/media-processing.schema';
import { ProcessingError } from '../utils/errors';

export interface CompletedVariantPayload {
  variant: RequestedVariant;
  objectKey: string;
  mimeType: 'image/webp';
  width: number;
  height: number;
  sizeBytes: number;
}

export interface MediaCallbackClient {
  reportCompleted(input: {
    mediaId: string;
    processingRequestId: string;
    variants: CompletedVariantPayload[];
    correlationId?: string;
  }): Promise<void>;
  reportFailed(input: {
    mediaId: string;
    processingRequestId: string;
    errorCode: string;
    retryable: boolean;
    correlationId?: string;
  }): Promise<void>;
}

async function sendCallback(
  mediaId: string,
  payload: Record<string, unknown>,
  correlationId?: string,
): Promise<void> {
  const url = new URL(
    `/internal/v1/media-items/${encodeURIComponent(mediaId)}/processing-results`,
    config.MEDIA_SERVICE_URL,
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.CALLBACK_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.INTERNAL_CALLBACK_TOKEN}`,
        ...(correlationId ? { 'X-Request-Id': correlationId } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (response.ok) {
      return;
    }

    // 4xx indicates permanent rejection (bad payload, deleted/missing item, conflict, bad auth).
    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
      throw new ProcessingError(
        'CALLBACK_REJECTED',
        `Media callback permanently rejected with HTTP ${response.status}.`,
        false,
      );
    }

    throw new ProcessingError(
      'CALLBACK_UNAVAILABLE',
      `Media callback returned transient HTTP ${response.status}.`,
      true,
    );
  } catch (error) {
    if (error instanceof ProcessingError) {
      throw error;
    }
    throw new ProcessingError(
      'CALLBACK_UNAVAILABLE',
      'Unable to reach Media Service callback endpoint.',
      true,
    );
  } finally {
    clearTimeout(timer);
  }
}

export const mediaCallbackClient: MediaCallbackClient = {
  async reportCompleted({ mediaId, processingRequestId, variants, correlationId }): Promise<void> {
    await sendCallback(
      mediaId,
      {
        processingRequestId,
        status: 'COMPLETED',
        variants,
        completedAt: new Date().toISOString(),
      },
      correlationId,
    );
  },

  async reportFailed({
    mediaId,
    processingRequestId,
    errorCode,
    retryable,
    correlationId,
  }): Promise<void> {
    await sendCallback(
      mediaId,
      {
        processingRequestId,
        status: 'FAILED',
        errorCode,
        retryable,
        failedAt: new Date().toISOString(),
      },
      correlationId,
    );
  },
};
