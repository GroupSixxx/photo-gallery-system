import type { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { config } from '../config';
import { logger } from './logger';

export interface StoredObjectStream {
  stream: Readable;
  contentType: string | undefined;
  contentLength: number | undefined;
}

export interface MediaStorage {
  putObject(input: {
    key: string;
    body: Buffer;
    contentType: string;
    metadata?: Record<string, string>;
  }): Promise<void>;
  getObjectStream(key: string): Promise<StoredObjectStream>;
  deleteObject(key: string): Promise<void>;
  deleteObjects(keys: string[]): Promise<void>;
  checkHealth(): Promise<boolean>;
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

export const mediaStorage: MediaStorage = {
  async putObject({ key, body, contentType, metadata }): Promise<void> {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: config.MINIO_BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.length,
        Metadata: metadata,
      }),
    );
  },

  async getObjectStream(key: string): Promise<StoredObjectStream> {
    const response = await s3Client.send(
      new GetObjectCommand({
        Bucket: config.MINIO_BUCKET,
        Key: key,
      }),
    );

    if (!response.Body) {
      throw new Error('Object storage returned an empty body.');
    }

    return {
      stream: response.Body as Readable,
      contentType: response.ContentType,
      contentLength: response.ContentLength,
    };
  },

  async deleteObject(key: string): Promise<void> {
    try {
      await s3Client.send(
        new DeleteObjectCommand({
          Bucket: config.MINIO_BUCKET,
          Key: key,
        }),
      );
    } catch (error) {
      // Deletion is idempotent; ignore already-missing objects.
      if (isNotFoundError(error)) {
        return;
      }
      throw error;
    }
  },

  async deleteObjects(keys: string[]): Promise<void> {
    const uniqueKeys = [...new Set(keys.filter((k) => k.length > 0))];
    for (const key of uniqueKeys) {
      try {
        await mediaStorage.deleteObject(key);
      } catch (error) {
        logger.warn('Failed to delete object from MinIO', {
          objectKey: key,
          reason: error instanceof Error ? error.message : 'unknown',
        });
        throw error;
      }
    }
  },

  async checkHealth(): Promise<boolean> {
    try {
      await s3Client.send(
        new HeadBucketCommand({
          Bucket: config.MINIO_BUCKET,
        }),
      );
      return true;
    } catch {
      return false;
    }
  },
};

export function closeStorageClient(): void {
  s3Client.destroy();
}
