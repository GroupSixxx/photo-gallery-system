import { logger } from './logger';

export interface ShutdownSteps {
  stopConsumers: () => Promise<void>;
  stopOutbox: () => Promise<void>;
  closeHttpServer: () => Promise<void>;
  closeRedis: () => Promise<void>;
  disconnectPrisma: () => Promise<void>;
}

export interface ShutdownHooks {
  log?: Pick<typeof logger, 'error'>;
  exit: (code: number) => void;
}

/**
 * Coordinate graceful shutdown without leaking cleanup failures as unhandled
 * rejections.
 *
 * RabbitMQ consumption, outbox dispatching and the HTTP server stop
 * concurrently. Only after those settle are Redis and Prisma released, so an
 * in-flight request or message handler retains its dependencies while
 * draining. Every step is attempted even if an earlier step fails, and a
 * failed step produces a non-zero exit code. The caller retains the
 * force-exit deadline.
 */
export async function runShutdown(
  steps: ShutdownSteps,
  hooks: ShutdownHooks,
): Promise<void> {
  const failures: Array<{ step: string; reason: string }> = [];

  const runStep = async (step: string, action: () => Promise<void>): Promise<void> => {
    try {
      await action();
    } catch (error) {
      failures.push({
        step,
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }
  };

  await Promise.all([
    runStep('consumers', steps.stopConsumers),
    runStep('outbox', steps.stopOutbox),
    runStep('httpServer', steps.closeHttpServer),
  ]);
  await runStep('redis', steps.closeRedis);
  await runStep('prisma', steps.disconnectPrisma);

  for (const failure of failures) {
    hooks.log?.error('Graceful shutdown step failed', failure);
  }
  hooks.exit(failures.length > 0 ? 1 : 0);
}
