import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config as defaultConfig, type GatewayConfig } from './config';
import { logger } from './logger';
import { proxyRequest } from './proxy';
import { buildRouteTable } from './routes';

async function probeReadiness(baseUrl: string, timeoutMs: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(new URL('/health/ready', baseUrl), {
      method: 'GET',
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function createApp(cfg: GatewayConfig = defaultConfig): express.Express {
  const app = express();
  app.disable('x-powered-by');
  if (cfg.TRUST_PROXY) {
    app.set('trust proxy', true);
  }

  const routes = buildRouteTable(cfg);

  // D-03: Public edge always establishes a fresh trusted X-Request-Id per request.
  app.use((req, res, next) => {
    const requestId = randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || cfg.corsOriginsList.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id'],
    }),
  );

  // Request log (metadata only — never bodies, tokens, or Authorization headers).
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path === '/health' || req.path === '/health/ready') return;
      logger.info('Gateway request', {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        durationMs: Date.now() - start,
      });
    });
    next();
  });

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', service: 'api-gateway' });
  });

  app.get('/health/ready', async (_req, res) => {
    const enabled = routes.filter((r) => r.enabled);
    const checks: Record<string, 'up' | 'down'> = {};
    await Promise.all(
      enabled.map(async (route) => {
        checks[route.name] = (await probeReadiness(route.target, cfg.HEALTH_CHECK_TIMEOUT_MS))
          ? 'up'
          : 'down';
      }),
    );
    const allUp = Object.values(checks).every((status) => status === 'up');
    res.status(allUp ? 200 : 503).json({
      status: allUp ? 'ready' : 'not_ready',
      checks,
    });
  });

  // Never expose internal-only endpoints (worker callbacks, service lookups) at the edge.
  app.use('/internal', (req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
        requestId: req.requestId ?? null,
      },
    });
  });

  for (const route of routes) {
    app.use(route.prefix, (req, res) => {
      const requestId = req.requestId ?? randomUUID();
      if (!route.enabled) {
        res.status(503).json({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: `The ${route.name} service route is not enabled yet.`,
            requestId,
          },
        });
        return;
      }

      proxyRequest({
        req,
        res,
        targetBaseUrl: route.target,
        maxBodyBytes: route.maxBodyBytes,
        timeoutMs: cfg.UPSTREAM_TIMEOUT_MS,
        requestId,
      });
    });
  }

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found.',
        requestId: req.requestId ?? null,
      },
    });
  });

  return app;
}
