import type { Request, Response } from 'express';
import { getBearerToken } from '../middleware/authenticate';
import { sharingService } from '../services/sharing.service';
import type {
  AccessCheckBody,
  CreateShareBody,
  ListSharesQuery,
  ResolvePublicShareBody,
  ShareIdParams,
  UpdateShareBody,
} from '../validators/sharing.validators';

export const sharingController = {
  async createShare(req: Request, res: Response): Promise<void> {
    const share = await sharingService.createShare(
      req.auth!.sub,
      req.body as CreateShareBody,
      {
        bearerToken: getBearerToken(req),
        requestId: req.requestId,
      },
    );

    res.status(201).json({ data: share });
  },

  async listOutgoingShares(req: Request, res: Response): Promise<void> {
    const query = (req.validatedQuery ?? req.query) as ListSharesQuery;
    const result = await sharingService.listOutgoingShares(req.auth!.sub, query);

    res.status(200).json({
      data: result.items,
      meta: result.meta,
    });
  },

  async listIncomingShares(req: Request, res: Response): Promise<void> {
    const query = (req.validatedQuery ?? req.query) as ListSharesQuery;
    const result = await sharingService.listIncomingShares(req.auth!.sub, query);

    res.status(200).json({
      data: result.items,
      meta: result.meta,
    });
  },

  async getShare(req: Request, res: Response): Promise<void> {
    const { shareId } = req.params as unknown as ShareIdParams;
    const share = await sharingService.getShare(req.auth!.sub, shareId);

    res.status(200).json({ data: share });
  },

  async updateShare(req: Request, res: Response): Promise<void> {
    const { shareId } = req.params as unknown as ShareIdParams;
    const share = await sharingService.updateShare(
      req.auth!.sub,
      shareId,
      req.body as UpdateShareBody,
      { requestId: req.requestId },
    );

    res.status(200).json({ data: share });
  },

  async revokeShare(req: Request, res: Response): Promise<void> {
    const { shareId } = req.params as unknown as ShareIdParams;
    const share = await sharingService.revokeShare(req.auth!.sub, shareId, {
      requestId: req.requestId,
    });

    res.status(200).json({ data: share });
  },

  async resolvePublicShare(req: Request, res: Response): Promise<void> {
    const resolved = await sharingService.resolvePublicShare(
      req.body as ResolvePublicShareBody,
      req.auth?.sub ?? null,
    );

    res.status(200).json({ data: resolved });
  },

  async checkAccess(req: Request, res: Response): Promise<void> {
    const result = await sharingService.checkAccess(
      req.auth?.sub ?? null,
      req.body as AccessCheckBody,
    );

    res.status(200).json({ data: result });
  },
};
