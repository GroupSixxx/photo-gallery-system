import type { AccountStatus, Prisma, UserRole } from '@prisma/client';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { AppError, Errors } from '../utils/errors';

const listUsersQuerySchema = z.object({
  search: z.string().trim().max(254).optional(),
  role: z.enum(['USER', 'ADMIN']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']).optional(),
});

const userIdParamSchema = z.object({
  userId: z.string().uuid(),
});

const updateStatusBodySchema = z.object({
  accountStatus: z.enum(['ACTIVE', 'SUSPENDED', 'DISABLED']),
});

const updateRoleBodySchema = z.object({
  role: z.enum(['USER', 'ADMIN']),
});

export interface AdminUserSummaryDto {
  totalUsers: number;
  verifiedUsers: number;
  adminUsers: number;
  loggedInUsers: number;
  activeSessions: number;
  suspendedUsers: number;
  disabledUsers: number;
}

export interface AdminUserItemDto {
  id: string;
  email: string;
  role: UserRole;
  accountStatus: AccountStatus;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  activeSessionCount: number;
  isOnline: boolean;
  lastActiveAt: string | null;
}

export const adminController = {
  async listUsers(req: Request, res: Response): Promise<void> {
    const parsedQuery = listUsersQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      throw Errors.validation(parsedQuery.error.issues);
    }

    const now = new Date();
    const { search, role, status } = parsedQuery.data;

    const allUsers = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        role: true,
        accountStatus: true,
        emailVerified: true,
        emailVerifiedAt: true,
        createdAt: true,
        updatedAt: true,
        sessions: {
          select: {
            revokedAt: true,
            expiresAt: true,
            lastUsedAt: true,
          },
          orderBy: { lastUsedAt: 'desc' },
        },
      },
    });

    const summary: AdminUserSummaryDto = {
      totalUsers: allUsers.length,
      verifiedUsers: 0,
      adminUsers: 0,
      loggedInUsers: 0,
      activeSessions: 0,
      suspendedUsers: 0,
      disabledUsers: 0,
    };

    const items: AdminUserItemDto[] = allUsers.map((user) => {
      const activeSessions = user.sessions.filter(
        (s) => s.revokedAt === null && s.expiresAt.getTime() > now.getTime(),
      );
      const isOnline = activeSessions.length > 0;
      const latestSession = activeSessions[0] ?? user.sessions[0] ?? null;

      if (user.emailVerified) summary.verifiedUsers += 1;
      if (user.role === 'ADMIN') summary.adminUsers += 1;
      if (user.accountStatus === 'SUSPENDED') summary.suspendedUsers += 1;
      if (user.accountStatus === 'DISABLED') summary.disabledUsers += 1;
      if (isOnline) summary.loggedInUsers += 1;
      summary.activeSessions += activeSessions.length;

      return {
        id: user.id,
        email: user.email,
        role: user.role,
        accountStatus: user.accountStatus,
        emailVerified: user.emailVerified,
        emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null,
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
        activeSessionCount: activeSessions.length,
        isOnline,
        lastActiveAt: latestSession ? latestSession.lastUsedAt.toISOString() : null,
      };
    });

    const normalizedSearch = search?.toLowerCase() ?? '';
    const filtered = items.filter((item) => {
      if (normalizedSearch && !item.email.toLowerCase().includes(normalizedSearch)) {
        return false;
      }
      if (role && item.role !== role) {
        return false;
      }
      if (status && item.accountStatus !== status) {
        return false;
      }
      return true;
    });

    res.status(200).json({ data: filtered, summary });
  },

  async updateStatus(req: Request, res: Response): Promise<void> {
    const params = userIdParamSchema.safeParse(req.params);
    if (!params.success) throw Errors.validation(params.error.issues);
    const body = updateStatusBodySchema.safeParse(req.body);
    if (!body.success) throw Errors.validation(body.error.issues);

    if (req.auth?.sub === params.data.userId && body.data.accountStatus !== 'ACTIVE') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'You cannot suspend or disable your own admin account.',
      );
    }

    const now = new Date();
    const updated = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const existing = await tx.user.findUnique({ where: { id: params.data.userId } });
      if (!existing) {
        throw Errors.notFound('User not found.');
      }

      const user = await tx.user.update({
        where: { id: params.data.userId },
        data: { accountStatus: body.data.accountStatus },
        select: {
          id: true,
          email: true,
          role: true,
          accountStatus: true,
          emailVerified: true,
          updatedAt: true,
        },
      });

      let revokedSessions = 0;
      if (body.data.accountStatus !== 'ACTIVE') {
        const result = await tx.authSession.updateMany({
          where: { userId: params.data.userId, revokedAt: null },
          data: { revokedAt: now },
        });
        revokedSessions = result.count;
      }

      return { user, revokedSessions };
    });

    res.status(200).json({
      data: {
        ...updated.user,
        updatedAt: updated.user.updatedAt.toISOString(),
        revokedSessions: updated.revokedSessions,
      },
    });
  },

  async updateRole(req: Request, res: Response): Promise<void> {
    const params = userIdParamSchema.safeParse(req.params);
    if (!params.success) throw Errors.validation(params.error.issues);
    const body = updateRoleBodySchema.safeParse(req.body);
    if (!body.success) throw Errors.validation(body.error.issues);

    if (req.auth?.sub === params.data.userId && body.data.role !== 'ADMIN') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'You cannot remove ADMIN role from your own account.',
      );
    }

    const existing = await prisma.user.findUnique({ where: { id: params.data.userId } });
    if (!existing) {
      throw Errors.notFound('User not found.');
    }

    const updated = await prisma.user.update({
      where: { id: params.data.userId },
      data: { role: body.data.role },
      select: {
        id: true,
        email: true,
        role: true,
        accountStatus: true,
        emailVerified: true,
        updatedAt: true,
      },
    });

    res.status(200).json({
      data: {
        ...updated,
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  },

  async revokeSessions(req: Request, res: Response): Promise<void> {
    const params = userIdParamSchema.safeParse(req.params);
    if (!params.success) throw Errors.validation(params.error.issues);

    const existing = await prisma.user.findUnique({ where: { id: params.data.userId } });
    if (!existing) {
      throw Errors.notFound('User not found.');
    }

    const result = await prisma.authSession.updateMany({
      where: { userId: params.data.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    res.status(200).json({
      data: {
        userId: params.data.userId,
        revokedSessions: result.count,
      },
    });
  },
};
