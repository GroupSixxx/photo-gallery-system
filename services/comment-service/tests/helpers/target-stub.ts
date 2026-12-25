import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { MediaStatus } from '../../src/services/target.client';

export interface StubAlbumResponse {
  status: number;
  body?: unknown;
  delayMs?: number;
}

export interface StubMediaResponse {
  status: number;
  body?: unknown;
  delayMs?: number;
}

export interface CapturedTargetRequest {
  method: string;
  path: string;
  authorization: string | undefined;
  requestId: string | undefined;
  shareToken: string | undefined;
  shareAlbumId: string | undefined;
}

export class TargetServicesStub {
  private readonly server = createServer((req, res) => void this.handle(req, res));
  private readonly albumHandlers = new Map<string, StubAlbumResponse>();
  private readonly mediaHandlers = new Map<string, StubMediaResponse>();
  readonly requests: CapturedTargetRequest[] = [];
  albumBaseUrl = '';
  mediaBaseUrl = '';

  async start(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = this.server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind target services stub');
    }
    const base = `http://127.0.0.1:${address.port}`;
    this.albumBaseUrl = base;
    this.mediaBaseUrl = base;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }

  reset(): void {
    this.albumHandlers.clear();
    this.mediaHandlers.clear();
    this.requests.length = 0;
  }

  allowAlbum(albumId: string, ownerId: string): void {
    this.albumHandlers.set(albumId, {
      status: 200,
      body: { data: { albumId, ownerId } },
    });
  }

  setAlbumResponse(albumId: string, response: StubAlbumResponse): void {
    this.albumHandlers.set(albumId, response);
  }

  allowMedia(mediaId: string, ownerId: string, status: MediaStatus = 'READY'): void {
    this.mediaHandlers.set(mediaId, {
      status: 200,
      body: { data: { mediaId, ownerId, status } },
    });
  }

  setMediaResponse(mediaId: string, response: StubMediaResponse): void {
    this.mediaHandlers.set(mediaId, response);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = req.url ?? '/';
    const headerValue = (name: string): string | undefined => {
      const raw = req.headers[name];
      return Array.isArray(raw) ? raw[0] : raw;
    };

    this.requests.push({
      method: req.method ?? 'GET',
      path,
      authorization: headerValue('authorization'),
      requestId: headerValue('x-request-id'),
      shareToken: headerValue('x-share-token'),
      shareAlbumId: headerValue('x-share-album-id'),
    });

    const albumMatch = path.match(/^\/api\/v1\/albums\/([^/?]+)$/);
    if (albumMatch) {
      const albumId = decodeURIComponent(albumMatch[1]!);
      const entry = this.albumHandlers.get(albumId) ?? {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'Album not found.' } },
      };
      await this.send(res, entry);
      return;
    }

    const mediaMatch = path.match(/^\/api\/v1\/media-items\/([^/?]+)$/);
    if (mediaMatch) {
      const mediaId = decodeURIComponent(mediaMatch[1]!);
      const entry = this.mediaHandlers.get(mediaId) ?? {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'Media not found.' } },
      };
      await this.send(res, entry);
      return;
    }

    res.statusCode = 404;
    res.end();
  }

  private async send(res: ServerResponse, entry: { status: number; body?: unknown; delayMs?: number }): Promise<void> {
    if (entry.delayMs && entry.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, entry.delayMs));
    }
    res.statusCode = entry.status;
    res.setHeader('Content-Type', 'application/json');
    if (typeof entry.body === 'string') {
      res.end(entry.body);
      return;
    }
    res.end(JSON.stringify(entry.body ?? {}));
  }
}
