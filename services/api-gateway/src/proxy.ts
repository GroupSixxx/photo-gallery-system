import http from 'node:http';
import https from 'node:https';
import type { Request, Response } from 'express';
import { logger } from './logger';

/**
 * Identity / internal headers that MUST be stripped at the public edge so
 * external callers can never impersonate users or internal services (D-02 / D-16).
 */
const STRIPPED_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'te',
  'upgrade',
  'proxy-authenticate',
  'proxy-authorization',
  'x-user-id',
  'x-user-email',
  'x-user-role',
  'x-user-roles',
  'x-forwarded-user',
  'x-service-identity',
  'x-internal-service',
  'x-internal-token',
]);

function sendGatewayError(
  res: Response,
  statusCode: number,
  code: string,
  message: string,
  requestId: string,
): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.status(statusCode).json({
    error: {
      code,
      message,
      requestId,
    },
  });
}

/**
 * Stream an incoming request to an upstream microservice with:
 * - spoofed identity header stripping
 * - fresh trusted `X-Request-Id` propagation (D-03)
 * - enforced Content-Length / streaming byte cap (`413 PAYLOAD_TOO_LARGE`)
 * - explicit timeout (`504 GATEWAY_TIMEOUT`) and safe error mapping (`502 BAD_GATEWAY`)
 */
export function proxyRequest(input: {
  req: Request;
  res: Response;
  targetBaseUrl: string;
  maxBodyBytes: number;
  timeoutMs: number;
  requestId: string;
}): void {
  const { req, res, targetBaseUrl, maxBodyBytes, timeoutMs, requestId } = input;

  // Reject declared oversized bodies immediately before opening an upstream socket.
  const contentLengthHeader = req.headers['content-length'];
  if (typeof contentLengthHeader === 'string') {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
      sendGatewayError(
        res,
        413,
        'PAYLOAD_TOO_LARGE',
        `Request body exceeds the maximum allowed size of ${maxBodyBytes} bytes.`,
        requestId,
      );
      return;
    }
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(req.originalUrl, targetBaseUrl);
  } catch {
    sendGatewayError(res, 502, 'BAD_GATEWAY', 'Invalid upstream target.', requestId);
    return;
  }

  const outboundHeaders: http.OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined || STRIPPED_REQUEST_HEADERS.has(key.toLowerCase())) {
      continue;
    }
    outboundHeaders[key] = value;
  }

  outboundHeaders['x-request-id'] = requestId;
  outboundHeaders['x-forwarded-for'] = req.ip ?? req.socket.remoteAddress ?? '';
  outboundHeaders['x-forwarded-proto'] = req.protocol;
  outboundHeaders['x-forwarded-host'] = req.headers.host ?? '';

  const transport = targetUrl.protocol === 'https:' ? https : http;

  const upstreamReq = transport.request(
    {
      hostname: targetUrl.hostname,
      port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method: req.method,
      headers: outboundHeaders,
      timeout: timeoutMs,
    },
    (upstreamRes) => {
      const status = upstreamRes.statusCode ?? 502;
      for (const [headerName, headerValue] of Object.entries(upstreamRes.headers)) {
        if (headerValue === undefined) continue;
        const lower = headerName.toLowerCase();
        if (lower === 'connection' || lower === 'transfer-encoding' || lower === 'keep-alive') {
          continue;
        }
        res.setHeader(headerName, headerValue);
      }
      // Always echo the gateway's trusted request ID.
      res.setHeader('X-Request-Id', requestId);
      res.status(status);
      upstreamRes.pipe(res);
    },
  );

  upstreamReq.on('timeout', () => {
    upstreamReq.destroy();
    sendGatewayError(res, 504, 'GATEWAY_TIMEOUT', 'Upstream service timed out.', requestId);
  });

  upstreamReq.on('error', (error) => {
    logger.warn('Upstream proxy error', {
      requestId,
      method: req.method,
      path: req.path,
      reason: error.message,
    });
    sendGatewayError(res, 502, 'BAD_GATEWAY', 'Upstream service is unavailable.', requestId);
  });

  // Enforce streaming byte cap for chunked requests without Content-Length.
  let transferredBytes = 0;
  req.on('data', (chunk: Buffer) => {
    transferredBytes += chunk.length;
    if (transferredBytes > maxBodyBytes) {
      upstreamReq.destroy();
      req.pause();
      sendGatewayError(
        res,
        413,
        'PAYLOAD_TOO_LARGE',
        `Request body exceeds the maximum allowed size of ${maxBodyBytes} bytes.`,
        requestId,
      );
      return;
    }
    upstreamReq.write(chunk);
  });

  req.on('end', () => {
    if (!upstreamReq.destroyed) {
      upstreamReq.end();
    }
  });

  req.on('error', () => {
    upstreamReq.destroy();
  });
}
