import './load-env';
import type { Server } from 'node:http';
import { createApp } from './app';
import { config } from './config';
import { logger } from './logger';
import { buildRouteTable } from './routes';

const app = createApp(config);
const server: Server = app.listen(config.PORT, () => {
  const activeRoutes = buildRouteTable(config)
    .filter((r) => r.enabled)
    .map((r) => r.prefix);
  logger.info('API Gateway listening', {
    port: config.PORT,
    env: config.NODE_ENV,
    activeRoutes,
  });
});

server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 30_000;

let shuttingDown = false;
const shutdown = (signal: string): void => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down API Gateway', { signal });
  server.close(() => process.exit(0));
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
