import type {
  CompletedVariantPayload,
  MediaCallbackClient,
} from '../clients/media-callback.client';
import {
  buildVariantObjectKey,
  isValidOriginalObjectKey,
  mediaProcessingRequestedSchema,
  type MediaProcessingRequestedEvent,
  type RequestedVariant,
} from '../events/media-processing.schema';
import type {
  GeneratedVariant,
  ImageProcessorOptions,
} from '../processors/image.processor';
import { generateVariants } from '../processors/image.processor';
import type { WorkerStorage } from '../storage/minio.storage';
import { classifyError, ProcessingError, type SafeFailureCode } from '../utils/errors';

export type DeliveryDecision =
  | { action: 'ack' }
  | { action: 'retry'; reasonCode: SafeFailureCode; message: string }
  | { action: 'dlq'; reasonCode: SafeFailureCode; message: string };

export interface ProcessMediaDependencies {
  storage: WorkerStorage;
  callbackClient: MediaCallbackClient;
  processor?: (
    buffer: Buffer,
    variants: RequestedVariant[],
    options: ImageProcessorOptions,
  ) => Promise<GeneratedVariant[]>;
  imageOptions: ImageProcessorOptions;
  maxRetries: number;
  log?: {
    info(message: string, context?: Record<string, unknown>): void;
    warn(message: string, context?: Record<string, unknown>): void;
    error(message: string, context?: Record<string, unknown>): void;
  };
}

/**
 * Pure message handler deciding exactly one terminal broker action (`ack`,
 * `retry`, or `dlq`). Never loops with `nack(requeue=true)`.
 */
export async function handleMediaProcessingMessage(
  rawBody: Buffer,
  retryCount: number,
  deps: ProcessMediaDependencies,
): Promise<DeliveryDecision> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return {
      action: 'dlq',
      reasonCode: 'INVALID_EVENT',
      message: 'Message body is not valid JSON.',
    };
  }

  const parsedEvent = mediaProcessingRequestedSchema.safeParse(parsedJson);
  if (!parsedEvent.success) {
    return {
      action: 'dlq',
      reasonCode: 'INVALID_EVENT',
      message: 'Event envelope failed schema validation.',
    };
  }

  const event: MediaProcessingRequestedEvent = parsedEvent.data;
  const { mediaId, ownerId, originalObjectKey, requestedVariants } = event.data;

  if (!isValidOriginalObjectKey(originalObjectKey, ownerId, mediaId)) {
    await safeReportFailure(deps, event, 'INVALID_OBJECT_KEY', false);
    return {
      action: 'dlq',
      reasonCode: 'INVALID_OBJECT_KEY',
      message: 'originalObjectKey does not match expected prefix.',
    };
  }

  const runSharp = deps.processor ?? generateVariants;

  try {
    const originalBuffer = await deps.storage.getOriginalBuffer(
      originalObjectKey,
      deps.imageOptions.maxBytes,
    );

    const generated = await runSharp(originalBuffer, requestedVariants, deps.imageOptions);

    const uploadedVariants: CompletedVariantPayload[] = [];
    for (const variant of generated) {
      const objectKey = buildVariantObjectKey(ownerId, mediaId, variant.variant);
      await deps.storage.putVariant({
        key: objectKey,
        body: variant.buffer,
        contentType: variant.mimeType,
      });
      uploadedVariants.push({
        variant: variant.variant,
        objectKey,
        mimeType: variant.mimeType,
        width: variant.width,
        height: variant.height,
        sizeBytes: variant.sizeBytes,
      });
    }

    await deps.callbackClient.reportCompleted({
      mediaId,
      processingRequestId: event.eventId,
      variants: uploadedVariants,
      correlationId: event.correlationId,
    });

    deps.log?.info('Processed media item', {
      eventId: event.eventId,
      mediaId,
      variants: uploadedVariants.map((v) => v.variant),
    });

    return { action: 'ack' };
  } catch (error) {
    const classified = classifyError(error);

    if (!classified.retryable) {
      if (classified.code !== 'CALLBACK_REJECTED') {
        await safeReportFailure(deps, event, classified.code, false);
      }
      deps.log?.warn('Permanent media processing failure', {
        eventId: event.eventId,
        mediaId,
        code: classified.code,
      });
      return { action: 'ack' };
    }

    if (retryCount >= deps.maxRetries) {
      await safeReportFailure(deps, event, classified.code, false);
      deps.log?.error('Media processing retries exhausted; sending to DLQ', {
        eventId: event.eventId,
        mediaId,
        code: classified.code,
        retryCount,
      });
      return {
        action: 'dlq',
        reasonCode: classified.code,
        message: classified.message,
      };
    }

    deps.log?.warn('Transient media processing failure; scheduling retry', {
      eventId: event.eventId,
      mediaId,
      code: classified.code,
      nextRetry: retryCount + 1,
    });
    return {
      action: 'retry',
      reasonCode: classified.code,
      message: classified.message,
    };
  }
}

async function safeReportFailure(
  deps: ProcessMediaDependencies,
  event: MediaProcessingRequestedEvent,
  errorCode: SafeFailureCode,
  retryable: boolean,
): Promise<void> {
  try {
    await deps.callbackClient.reportFailed({
      mediaId: event.data.mediaId,
      processingRequestId: event.eventId,
      errorCode,
      retryable,
      correlationId: event.correlationId,
    });
  } catch (callbackError) {
    const err = callbackError instanceof ProcessingError ? callbackError.code : 'CALLBACK_UNAVAILABLE';
    deps.log?.error('Failed to deliver terminal failure callback', {
      eventId: event.eventId,
      mediaId: event.data.mediaId,
      callbackErrorCode: err,
    });
  }
}
