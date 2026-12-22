import http from 'node:http';

export interface RecordedMediaRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface MediaStub {
  url: string;
  requests: RecordedMediaRequest[];
  close: () => Promise<void>;
}

export type MediaStubHandler = (
  req: RecordedMediaRequest,
  res: http.ServerResponse,
) => void | Promise<void>;

export function writeJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

export function mediaItemResponse(input: {
  mediaId: string;
  ownerId: string;
  status?: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
}): Record<string, unknown> {
  return {
    data: {
      mediaId: input.mediaId,
      ownerId: input.ownerId,
      originAlbumId: null,
      originalFilename: 'photo.png',
      mimeType: 'image/png',
      sizeBytes: 128,
      width: 16,
      height: 16,
      status: input.status ?? 'READY',
      errorCode: null,
      variants: [],
      processedAt: null,
      createdAt: '2026-12-21T12:00:00.000Z',
      updatedAt: '2026-12-21T12:00:00.000Z',
    },
  };
}

/**
 * Start a local HTTP stub standing in for Media Service
 * `GET /api/v1/media-items/:mediaId`.
 */
export async function startMediaStub(handler: MediaStubHandler): Promise<MediaStub> {
  const requests: RecordedMediaRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const recorded: RecordedMediaRequest = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(recorded);
      Promise.resolve(handler(recorded, res)).catch(() => {
        if (!res.headersSent) {
          writeJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'stub error' } });
        } else {
          res.destroy();
        }
      });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Media stub did not bind to a TCP port');
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
