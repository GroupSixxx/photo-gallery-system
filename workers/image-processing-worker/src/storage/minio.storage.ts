import type { Readable } from 'node:stream';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from '../config';
import { ProcessingError } from '../utils/errors';

export interface WorkerStorage {
  getOriginalBuffer(key: string, maxBytes: number): Promise<Buffer>;
  putVariant(input: { key: string; body: Buffer; contentType: string }): Promise<void>;
}

const s3Client = new S3Client({
  endpoint: config.MINIO_ENDPOINT,
  region: config.MINIO_REGION,
  forcePathStyle: true,
  credentials: {
    accessKeyId: config.MINIO_ACCESS_KEY,
    secretAccessKey: config.MINIO_SECRET_KEY,
  },
});

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return err.name === 'NoSuchKey' || err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404;
}

async function streamToBoundedBuffer(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) {
      stream.destroy();
      throw new ProcessingError(
        'IMAGE_TOO_LARGE',
        `Original image exceeds maximum allowed size of ${maxBytes} bytes.`,
        false,
      );
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks, total);
}

export const workerStorage: WorkerStorage = {
  async getOriginalBuffer(key: string, maxBytes: number): Promise<Buffer> {
    try {
      const response = await s3Client.send(
        new GetObjectCommand({
          Bucket: config.MINIO_BUCKET,
          Key: key,
        }),
      );

      if (response.ContentLength !== undefined && response.ContentLength > maxBytes) {
        throw new ProcessingError(
          'IMAGE_TOO_LARGE',
          `Original image exceeds maximum allowed size of ${maxBytes} bytes.`,
          false,
        );
      }
      if (!response.Body) {
        throw new ProcessingError('IMAGE_CORRUPT', 'Original image object is empty.', false);
      }

      return await streamToBoundedBuffer(response.Body as Readable, maxBytes);
    } catch (error) {
      if (error instanceof ProcessingError) {
        throw error;
      }
      if (isNotFoundError(error)) {
        throw new ProcessingError('ORIGINAL_NOT_FOUND', 'Original image object was not found.', false);
      }
      throw new ProcessingError(
        'STORAGE_UNAVAILABLE',
        'Object storage read failed.',
        true,
      );
    }
  },

  async putVariant({ key, body, contentType }): Promise<void> {
    try {
      await s3Client.send(
        new PutObjectCommand({
          Bucket: config.MINIO_BUCKET,
          Key: key,
          Body: body,
          ContentType: contentType,
          ContentLength: body.length,
        }),
      );
    } catch {
      throw new ProcessingError('STORAGE_UNAVAILABLE', 'Object storage write failed.', true);
    }
  },
};

export function closeStorageClient(): void {
  s3Client.destroy();
}
