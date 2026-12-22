import './load-env';
import { MediaProcessingConsumer } from './consumers/rabbitmq.consumer';
import { closeStorageClient } from './storage/minio.storage';
import { logger } from './utils/logger';

async function bootstrap(): Promise<void> {
  const consumer = new MediaProcessingConsumer();
  await consumer.start();

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Shutting down Image Processing Worker', { signal });
    await consumer.stop();
    closeStorageClient();
    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

bootstrap().catch((error) => {
  logger.error('Fatal worker startup error', {
    reason: error instanceof Error ? error.message : 'unknown',
  });
  process.exit(1);
});
