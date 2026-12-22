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
