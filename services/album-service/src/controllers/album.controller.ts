import type { NextFunction, Request, Response } from 'express';
import { getBearerToken } from '../middleware/authenticate';
import { albumService } from '../services/album.service';
import { Errors } from '../utils/errors';
import type { AccessTokenClaims } from '../utils/jwt';
import type {
  AddAlbumMediaBody,
  AlbumIdParams,
  AlbumMediaParams,
  CreateAlbumBody,
  ListAlbumMediaQuery,
  ListAlbumsQuery,
  ReorderAlbumMediaBody,
  UpdateAlbumBody,
} from '../validators/album.validators';

/** Thin HTTP layer; business rules live in AlbumService. */
function requireAuth(req: Request): AccessTokenClaims {
  if (!req.auth) {
    throw Errors.unauthenticated();
  }
  return req.auth;
}

function extractOptionalBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return undefined;
  }
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : undefined;
}

function extractShareToken(req: Request): string | undefined {
  const header = req.headers['x-share-token'];
  if (typeof header === 'string' && header.trim().length > 0) {
    return header.trim();
  }
  const queryToken = req.query.shareToken;
  if (typeof queryToken === 'string' && queryToken.trim().length > 0) {
    return queryToken.trim();
  }
  return undefined;
}

export const albumController = {
  async listAlbums(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const auth = requireAuth(req);
      const query = req.validatedQuery as ListAlbumsQuery;
      const result = await albumService.listAlbums(auth.sub, query);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  },

  async createAlbum(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const auth = requireAuth(req);
      const body = req.body as CreateAlbumBody;
      const album = await albumService.createAlbum(auth.sub, body, {
        correlationId: req.requestId,
      });
      res.status(201).json({ data: album });
    } catch (error) {
      next(error);
    }
  },

  async getAlbum(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { albumId } = req.params as AlbumIdParams;
      const album = await albumService.getAlbum(albumId, req.auth?.sub ?? null, {
        bearerToken: extractOptionalBearerToken(req),
        shareToken: extractShareToken(req),
        requestId: req.requestId,
      });
      res.status(200).json({ data: album });
    } catch (error) {
      next(error);
    }
  },

  async updateAlbum(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const auth = requireAuth(req);
      const { albumId } = req.params as AlbumIdParams;
      const body = req.body as UpdateAlbumBody;
      const album = await albumService.updateAlbum(
        albumId,
        auth.sub,
        body,
        { correlationId: req.requestId },
        {
          bearerToken: extractOptionalBearerToken(req),
          shareToken: extractShareToken(req),
          requestId: req.requestId,
        },
      );
      res.status(200).json({ data: album });
    } catch (error) {
      next(error);
    }
  },

  async deleteAlbum(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const auth = requireAuth(req);
      const { albumId } = req.params as AlbumIdParams;
      await albumService.deleteAlbum(albumId, auth.sub, {
        correlationId: req.requestId,
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },

  async listAlbumMedia(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { albumId } = req.params as AlbumIdParams;
      const query = req.validatedQuery as ListAlbumMediaQuery;
      const result = await albumService.listAlbumMedia(
        albumId,
        req.auth?.sub ?? null,
        query,
        {
          bearerToken: extractOptionalBearerToken(req),
          shareToken: extractShareToken(req),
          requestId: req.requestId,
        },
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  },

  async addAlbumMedia(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const auth = requireAuth(req);
      const { albumId } = req.params as AlbumIdParams;
      const body = req.body as AddAlbumMediaBody;
      const membership = await albumService.addAlbumMedia({
        albumId,
        callerId: auth.sub,
        mediaId: body.mediaId,
        bearerToken: getBearerToken(req),
        requestId: req.requestId,
        context: { correlationId: req.requestId },
        access: {
          bearerToken: extractOptionalBearerToken(req),
          shareToken: extractShareToken(req),
          requestId: req.requestId,
        },
      });
      res.status(201).json({ data: membership });
    } catch (error) {
      next(error);
    }
  },

  async removeAlbumMedia(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const auth = requireAuth(req);
      const { albumId, mediaId } = req.params as AlbumMediaParams;
      await albumService.removeAlbumMedia({
        albumId,
        callerId: auth.sub,
        mediaId,
        context: { correlationId: req.requestId },
        access: {
          bearerToken: extractOptionalBearerToken(req),
          shareToken: extractShareToken(req),
          requestId: req.requestId,
        },
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },

  async reorderAlbumMedia(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const auth = requireAuth(req);
      const { albumId } = req.params as AlbumIdParams;
      const body = req.body as ReorderAlbumMediaBody;
      const result = await albumService.reorderAlbumMedia({
        albumId,
        callerId: auth.sub,
        orderedMediaIds: body.orderedMediaIds,
        context: { correlationId: req.requestId },
        access: {
          bearerToken: extractOptionalBearerToken(req),
          shareToken: extractShareToken(req),
          requestId: req.requestId,
        },
      });
      res.status(200).json({ data: result });
    } catch (error) {
      next(error);
    }
  },
};
