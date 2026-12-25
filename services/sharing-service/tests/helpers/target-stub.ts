import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export interface StubTargetResponse {
  status: number;
  body?: unknown;
  delayMs?: number;
}

export interface CapturedTargetRequest {
  method: string;
  path: string;
  authorization: string | undefined;
  requestId: string | undefined;
}

export class TargetServicesStub {
  private readonly server = createServer((req, res) => void this.handle(req, res));
  private readonly albumHandlers = new Map<string, StubTargetResponse>();
  private readonly mediaHandlers = new Map<string, StubTargetResponse>();
  private readonly emailHandlers = new Map<string, StubTargetResponse>();
  readonly requests: CapturedTargetRequest[] = [];
  albumBaseUrl = '';
  mediaBaseUrl = '';
  authBaseUrl = '';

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
    this.authBaseUrl = base;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }

  reset(): void {
    this.albumHandlers.clear();
    this.mediaHandlers.clear();
    this.emailHandlers.clear();
    this.requests.length = 0;
  }

  allowAlbum(albumId: string, ownerId: string): void {
    this.albumHandlers.set(albumId.toLowerCase(), {
      status: 200,
      body: { data: { albumId, ownerId } },
    });
  }

  setAlbumResponse(albumId: string, response: StubTargetResponse): void {
    this.albumHandlers.set(albumId.toLowerCase(), response);
  }

  allowMedia(mediaId: string, ownerId: string): void {
    this.mediaHandlers.set(mediaId.toLowerCase(), {
      status: 200,
      body: { data: { mediaId, ownerId } },
    });
  }

  allowEmail(email: string, userId: string): void {
    const normalized = email.trim().toLowerCase();
    this.emailHandlers.set(normalized, {
      status: 200,
      body: { data: { userId, email: normalized } },
    });
  }

  setMediaResponse(mediaId: string, response: StubTargetResponse): void {
    this.mediaHandlers.set(mediaId.toLowerCase(), response);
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
    });

    if (path === '/internal/v1/users/lookup-by-email' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      let email = '';
      try {
        email = String((JSON.parse(Buffer.concat(chunks).toString('utf8')) as { email?: unknown }).email ?? '')
          .trim()
          .toLowerCase();
      } catch {
        email = '';
      }
      const entry = this.emailHandlers.get(email) ?? {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'No user was found with that email address.' } },
      };
      await this.send(res, entry);
      return;
    }

    const albumMatch = path.match(/^\/api\/v1\/albums\/([^/?]+)$/);
    if (albumMatch) {
      const albumId = decodeURIComponent(albumMatch[1]!).toLowerCase();
      const entry = this.albumHandlers.get(albumId) ?? {
        status: 404,
        body: { error: { code: 'NOT_FOUND', message: 'Album not found.' } },
      };
      await this.send(res, entry);
      return;
    }

    const mediaMatch = path.match(/^\/api\/v1\/media-items\/([^/?]+)$/);
    if (mediaMatch) {
      const mediaId = decodeURIComponent(mediaMatch[1]!).toLowerCase();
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

  private async send(res: ServerResponse, entry: StubTargetResponse): Promise<void> {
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
