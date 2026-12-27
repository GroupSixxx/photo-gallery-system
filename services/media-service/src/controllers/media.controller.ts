import type { NextFunction, Request, Response } from 'express';
import { mediaService } from '../services/media.service';
import { Errors } from '../utils/errors';
import {
  contentQuerySchema,
  listMediaQuerySchema,
  mediaIdParamsSchema,
  processingResultSchema,
  updateMediaBodySchema,
  uploadBodySchema,
} from '../validators/media.validators';

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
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

function extractShareAlbumId(req: Request): string | undefined {
  const header = req.headers['x-share-album-id'];
  const candidate =
    typeof header === 'string' && header.trim().length > 0
      ? header.trim()
      : typeof req.query.albumId === 'string' && req.query.albumId.trim().length > 0
        ? req.query.albumId.trim()
        : undefined;
  if (!candidate) return undefined;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate)
    ? candidate.toLowerCase()
    : undefined;
}

export async function uploadMediaController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) {
      throw Errors.unauthenticated();
    }

    const parsedBody = uploadBodySchema.safeParse(req.body ?? {});
    if (!parsedBody.success) {
      throw Errors.validation(parsedBody.error.issues);
    }

    const file = req.file;
    if (!file) {
      throw Errors.validation([{ field: 'file', message: 'An image file is required.' }]);
    }

    const data = await mediaService.uploadMedia({
      ownerId: auth.sub,
      bearerToken: extractBearerToken(req),
      requestId: req.requestId,
      originAlbumId: parsedBody.data.originAlbumId,
      fileBuffer: file.buffer,
      rawFilename: file.originalname,
    });

    res.status(201).json({ data });
  } catch (error) {
    next(error);
  }
}

export async function listMediaController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) {
      throw Errors.unauthenticated();
    }

    const parsedQuery = listMediaQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      throw Errors.validation(parsedQuery.error.issues);
    }

    const result = await mediaService.listOwnMedia({
      ownerId: auth.sub,
      page: parsedQuery.data.page,
      limit: parsedQuery.data.limit,
      status: parsedQuery.data.status,
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function getMediaController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsedParams = mediaIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      throw Errors.validation(parsedParams.error.issues);
    }

    const bearer = extractBearerToken(req);
    const data = await mediaService.getMediaMetadata({
      mediaId: parsedParams.data.mediaId,
      callerId: req.auth?.sub ?? null,
      bearerToken: bearer || undefined,
      shareToken: extractShareToken(req),
      shareAlbumId: extractShareAlbumId(req),
      requestId: req.requestId,
    });

    res.status(200).json({ data });
  } catch (error) {
    next(error);
  }
}

export async function getMediaContentController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsedParams = mediaIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      throw Errors.validation(parsedParams.error.issues);
    }

    const parsedQuery = contentQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      throw Errors.validation(parsedQuery.error.issues);
    }

    const bearer = extractBearerToken(req);
    const content = await mediaService.getMediaContent({
      mediaId: parsedParams.data.mediaId,
      callerId: req.auth?.sub ?? null,
      bearerToken: bearer || undefined,
      shareToken: extractShareToken(req),
      shareAlbumId: extractShareAlbumId(req),
      requestId: req.requestId,
      variant: parsedQuery.data.variant,
      download: parsedQuery.data.download,
      trackView: parsedQuery.data.track === 'view',
    });

    const disposition = parsedQuery.data.download ? 'attachment' : 'inline';
    res.setHeader('Content-Type', content.mimeType);
    res.setHeader('Content-Length', String(content.contentLength));
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${encodeURIComponent(content.filename)}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');

    content.stream.stream.on('error', (streamError) => {
      if (!res.headersSent) {
        next(Errors.storageError());
      } else {
        res.destroy(streamError);
      }
    });
    content.stream.stream.pipe(res);
  } catch (error) {
    next(error);
  }
}

export async function updateMediaController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) {
      throw Errors.unauthenticated();
    }

    const parsedParams = mediaIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      throw Errors.validation(parsedParams.error.issues);
    }

    const parsedBody = updateMediaBodySchema.safeParse(req.body ?? {});
    if (!parsedBody.success) {
      throw Errors.validation(parsedBody.error.issues);
    }

    const bearer = extractBearerToken(req);
    const data = await mediaService.updateMediaMetadata({
      mediaId: parsedParams.data.mediaId,
      callerId: auth.sub,
      bearerToken: bearer || undefined,
      shareToken: extractShareToken(req),
      shareAlbumId: extractShareAlbumId(req),
      requestId: req.requestId,
      originalFilename: parsedBody.data.originalFilename,
    });

    res.status(200).json({ data });
  } catch (error) {
    next(error);
  }
}

export async function deleteMediaController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) {
      throw Errors.unauthenticated();
    }

    const parsedParams = mediaIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      throw Errors.validation(parsedParams.error.issues);
    }

    await mediaService.deleteMedia({
      mediaId: parsedParams.data.mediaId,
      callerId: auth.sub,
      requestId: req.requestId,
    });

    res.status(204).send();
  } catch (error) {
    next(error);
  }
}

export async function recordProcessingResultController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const parsedParams = mediaIdParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      throw Errors.validation(parsedParams.error.issues);
    }

    const parsedBody = processingResultSchema.safeParse(req.body);
    if (!parsedBody.success) {
      throw Errors.validation(parsedBody.error.issues);
    }

    const data = await mediaService.recordProcessingResult({
      mediaId: parsedParams.data.mediaId,
      payload: parsedBody.data,
      requestId: req.requestId,
    });

    res.status(200).json({ data });
  } catch (error) {
    next(error);
  }
}
